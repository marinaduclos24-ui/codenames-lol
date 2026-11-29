// ============================================================================
//  Codenames LoL — client — ÉTAPE 2 : écran d'entrée + lobby v2 (D-026)
// ----------------------------------------------------------------------------
//  Principe (UI-1, D-016) : la page ne décide de RIEN. Elle envoie des
//  INTENTIONS au serveur (un clic = un emit) et affiche ce que le serveur
//  envoie (événement « lobby »). Un refus = message du serveur tel quel.
//
//  Le lobby v2 (D-026) : 5 zones cliquables (attente + 4 carrés équipe/rôle)
//  avec un jeton par joueur.
//  - un clic sur une zone = position complète (équipe + rôle) ;
//  - badge « Toi » : le serveur envoie l'id de chacun (S10) ; la page se
//    reconnaît en comparant à son propre socket.id ;
//  - Prêt en bas à gauche (global, réversible), N/8, « Copier », « Lancer »
//    (actif seulement si le serveur dit peutLancer.ok, sinon le motif).
//
//  (ÉTAPE 3 : partie — plateau, indice, sélection, fin, rejouer)
// ============================================================================

const socket = io(); // même page = même serveur : pas d'adresse à donner

const $ = (id) => document.getElementById(id);

// --- 4 écrans : un seul est « visible » à la fois ----------------------------

function afficherEcran(nom) {
  $("ecran-entree").classList.toggle("visible", nom === "entree");
  $("ecran-lobby").classList.toggle("visible", nom === "lobby");
  $("ecran-partie").classList.toggle("visible", nom === "partie");
  $("ecran-fin").classList.toggle("visible", nom === "fin");
}

// --- D-032 : badge permanent + bandeau de tour ------------------------------------
// Regle decidee par Marina : l'équipe et le rôle de chacun ne sont PAS
// un secret (visibles dès le lobby) ; donc afficher les NOMS des joueurs actifs
// (vue.actifs, fourni par le serveur) et le badge personnel, en PERMANENCE.

// Badge permanent, peint à chaque vue de partie (donc visible dans tous les états) :
//   « Ton équipe : Blue Side · Rôle : Espion »
function badgeMonJoueur(vue) {
  const eq = NOMS_EQUIPE[vue.equipe] || vue.equipe || "aucune";
  const ro = ROLE_NOM[vue.role] || vue.role || "aucun";
  return "Ton équipe : " + eq + " · Rôle : " + ro;
}

// Le bandeau de tour BOUGE avec l'état du jeu :
//   INDICE    → « Au tour de Alice, espion de l'équipe Blue Side »
//   SELECTION → « Au tour de Dave, agent(s) de l'équipe Blue Side »
//   FIN       → « Partie terminée »
function texteTour(vue) {
  const noms = (vue.actifs || []).join(" et ");
  const eq = NOMS_EQUIPE[vue.equipeATour] || vue.equipeATour;
  if (vue.etat === "FIN") return "Partie terminée";
  const role = vue.etat === "INDICE" ? "espion de l'équipe" : "agent(s) de l'équipe";
  return noms
    ? "Au tour de " + noms + ", " + role + " " + eq
    : "Au tour de " + eq + " (" + ETAT_NOM[vue.etat] + ")";
}

// --- Toast : un refus du serveur, affiché tel quel (D-016) -------------------

let timerToast = null;

function toast(message) {
  const t = $("toast");
  t.textContent = message;
  t.style.display = "block";
  clearTimeout(timerToast);
  timerToast = setTimeout(() => {
    t.style.display = "none";
  }, 4000);
}

// --- Le lobby v2 (D-026) ------------------------------------------------------
// dernierLobby : le DERNIER état reçu du serveur = la seule « mémoire »
// de la page (UI-1 : la page ne décide rien, elle se souvient du
// dernier mot du serveur — ici utile pour savoir SI JE SUIS prêt).
let dernierLobby = null;

// Chaque joueur = 1 JETON (une pastille avec le nom + badges).
// La page ne fait QUE redessiner : elle reçoit l'état, elle le peint.

// Où se trouve le jeton d'un joueur ? -> id du <div class="jetons">.
function zoneDuJoueur(j) {
  if (!j.equipe) return "attente";
  return j.equipe + "-" + (j.role === "agent" ? "agents" : "espions"); // ex. "blue-espions", "red-agents"
}

// Le nom d'un joueur, plus ses badges « Toi » et « Hôte ».
// « Toi » : le serveur envoie l'id de chacun (S10) ; je me reconnais
// en comparant à mon propre socket.id. C'est la seule comparaison
// d'identité de toute la page.
function badgesDuJoueur(j) {
  let b = "";
  if (j.id === socket.id) b += '<span class="badge badge-toi">Toi</span>';
  if (j.host) b += '<span class="badge badge-hote">Hôte</span>';
  return b;
}

function afficherLobby(data) {
  $("code-salle").textContent = data.code;
  $("nb-joueurs").textContent = data.joueurs.length + " / 8 joueurs";

  // 1) Vider les 5 zones.
  for (const z of ["attente", "blue-agents", "blue-espions", "red-agents", "red-espions"])
    $("jetons-" + z).innerHTML = "";

  // 2) Poser un jeton par joueur, dans SA zone.
  for (const j of data.joueurs) {
    const jeton = document.createElement("span");
    jeton.className = "jeton";
    jeton.innerHTML = badgesDuJoueur(j) + j.nom;
    $("jetons-" + zoneDuJoueur(j)).appendChild(jeton);
  }

  // 3) Ma zone est surlignée (bordure pleine au lieu de pointillée).
  const moi = data.joueurs.find((j) => j.id === socket.id);
  for (const zoneEl of document.querySelectorAll(".zone")) {
    const choisie = moi && zoneEl.getAttribute("data-zone") === zoneDuJoueur(moi);
    zoneEl.classList.toggle("choisie", !!choisie);
  }

  // 4) Mon état de prêt (bas gauche) + « Lancer » (bas droite).
  const prete = moi ? moi.prete : false;
  const b = $("btn-prete");
  b.textContent = prete ? "Prêt" : "Pas prêt";
  b.classList.toggle("prete", prete);
  $("btn-lancer").disabled = !data.peutLancer.ok;
  $("motif-lancer").textContent = data.peutLancer.ok ? "" : data.peutLancer.motif;
}

// --- Événements venus du serveur ---------------------------------------------

socket.on("lobby", (data) => {
  // Le serveur est la source de vérité : je garde l'état reçu, je me redessine.
  dernierLobby = data;
  afficherEcran("lobby");
  afficherLobby(data);
});

socket.on("partieDemarree", () => {
  // La partie commence : l'écran « partie » arrive avec la Leçon 3.
  afficherEcran("partie");
});

socket.on("partieTerminee", (d) => {
  // R7/D-021 : la salle est détruite côté serveur. UI-4 : pas de
  // reconnexion — la page rechargée repart de l'écran d'entrée.
  $("fin-titre").textContent = "Connexion perdue";
  $("fin-motif").textContent = d.motif;
  afficherEcran("fin");
});

socket.on("salleFermee", (d) => {
  $("fin-titre").textContent = "Salle fermée";
  $("fin-motif").textContent = d.motif;
  afficherEcran("fin");
});

// --- Le plateau de partie (Leçon 3) ------------------------------------------
//  UI-1 : la page ne décide de RIEN. Elle PEINT la vue « partie » envoyée par
//  le serveur et envoie des INTENTIONS :
//    - clic sur une tuile   = selectionner { idTuile }
//    - formulaire d'indice  = donnerIndice { mot, nombre }
//    - « Rejouer » en fin   = rejouer {}
//  Le serveur est le SEUL juge : un refus s'affiche tel quel (D-016).
//  Le secret est déjà découpé PAR LE SERVEUR : les agents reçoivent couleur =
//  null sur leurs tuiles non révélées ; les espions reçoivent les vraies
//  couleurs (D-028 : les DEUX espions, tout le temps).

let vuePartieCourante = null;   // la dernière vue « partie » reçue

const NOMS_EQUIPE = { blue: "Blue Side", red: "Red Side" };
const ROLE_NOM = { espion: "Espion", agent: "agent" };
const ETAT_NOM = { INDICE: "INDICE", SELECTION: "SÉLECTION", FIN: "FIN" };
const RAISON_FIN = {
  assassin: "l'assassin a été révélé",
  "tous ses mots reveles": "tous ses mots ont été révélés",
};
const COULEUR_TEXTE = { blue: "Bleue", red: "Rouge", neutral: "Neutre", assassin: "NOIRE" };

function peindrePlateau(plateau) {
  const gr = $("plateau");
  gr.innerHTML = "";
  for (const t of plateau) {
    const div = document.createElement("div");
    div.id = "tuile-" + t.id;
    div.className = "tuile";
    div.textContent = t.mot;
    if (t.couleur) div.dataset.couleur = t.couleur;   // l'agent ne verra jamais ça
    const clicAutorise = !t.revelee && vuePartieCourante.etat !== "FIN";
    if (t.revelee) div.classList.add("revelee");
    div.addEventListener("click", () => {
      if (!clicAutorise) return;                     // révélée ou fin : rien
      socket.emit("selectionner", { idTuile: t.id }, (rep) => {
        if (!rep.ok) toast(rep.message);             // refus : tel quel (D-016)
      });
    });
    gr.appendChild(div);
  }
}

function peindreJournal(historique) {
  const j = $("journal");
  if (!historique || historique.length === 0) {
    j.textContent = "(rien pour l'instant)";
    return;
  }
  let html = "";
  for (const h of historique) {
    if (h.type === "indice") {
      html += '<div class="entree-indice">💬 ' + NOMS_EQUIPE[h.equipe] +
        " donne l'indice « " + h.mot + " » × " + h.nombre + "</div>";
    } else if (h.type === "revele") {
      const bonne = h.couleur === "blue" || h.couleur === "red";
      html += '<div class="' + (bonne ? "entree-sel-ok" : "entree-sel-kof") + '">' +
        "🎴 Tuile N°" + h.idTuile + " « " + h.mot + " » → " +
        (COULEUR_TEXTE[h.couleur] || h.couleur) + (bonne ? " ✓" : " ✗") + "</div>";
    }
  }
  j.innerHTML = html;
}

socket.on("partie", (vue) => {
  vuePartieCourante = vue;
  afficherEcran("partie");

  // 1) Panneau de score + tour
  $("titre-jeu").textContent =
    "Blue Side " + vue.score.blue + "/" + vue.objectif.blue +
    " — Red Side " + vue.score.red + "/" + vue.objectif.red;
  $("badge-joueur").textContent = badgeMonJoueur(vue); // D-032 : badge permanent
  $("bande-tour").textContent = texteTour(vue);         // D-032 : qui joue

  // 2) Bandeau d'indice
  const bande = $("bande-indice");
  if (vue.etat === "INDICE") {
    bande.textContent = vue.estEspionATour
      ? "À toi de donner l'indice ! (il reste " + (vue.objectif[vue.equipe] - vue.score[vue.equipe]) + " mot(s) à ton équipe)"
      : "En attente de l'indice de l'espion de " + NOMS_EQUIPE[vue.equipeATour] + "…";
  } else if (vue.etat === "SELECTION" && vue.indiceActif) {
    bande.textContent =
      "Indice de " + NOMS_EQUIPE[vue.indiceActif.equipe] + " : « " + vue.indiceActif.mot +
      " » × " + vue.indiceActif.nombre + " — " + vue.bonnesDuTour + " bonne(s) pour l'instant.";
  } else {
    bande.textContent = "";
  }

  // 3) Formulaire d'indice : visible UNIQUEMENT si TOI = espion au tour ET état INDICE
  $("formulaire-indice").style.display = (vue.estEspionATour && vue.etat === "INDICE") ? "block" : "none";

  // 4) Le plateau (le secret est déjà découpé par le serveur — D-028)
  peindrePlateau(vue.plateau);

  // 5) Le journal
  peindreJournal(vue.historique);

  // 6) La fin : bloc visible + « Rejouer » actif seulement si FIN
  const fin = !!vue.fin;
  $("fin-jeu").style.display = fin ? "block" : "none";
  $("btn-rejouer").disabled = !fin;
  if (fin) {
    $("fin-vainqueur").textContent = NOMS_EQUIPE[vue.fin.vainqueur] + " GAGNE !";
    $("fin-motif").textContent = "Raison : " + (RAISON_FIN[vue.fin.raison] || vue.fin.raison);
    $("fin-score").textContent = "Score final — Blue Side " + vue.score.blue + "/" + vue.objectif.blue +
      " · Red Side " + vue.score.red + "/" + vue.objectif.red;
  }
});

// --- Les INTENTIONS de l'écran de jeu -----------------------------------------

$("btn-indice").addEventListener("click", () => {
  const mot = $("indice-mot").value.trim();
  const nombre = $("indice-nombre").value.trim();
  if (!mot || !nombre) return;   // formulaire vide : RIEN (la page ne devine pas)
  socket.emit("donnerIndice", { mot, nombre }, (rep) => {
    if (rep.ok) {
      $("indice-mot").value = "";
      $("indice-nombre").value = "";
    } else toast(rep.message);   // refus : tel quel (D-016)
  });
});

$("btn-rejouer").addEventListener("click", () => {
  socket.emit("rejouer", {}, (rep) => {
    toast(rep.message);          // ok ou refus : message du serveur tel quel
  });
});

socket.on("retourLobby", (d) => {
  // D-022 : « rejouer » accepté = retour au lobby (équipes et rôles conservés)
  vuePartieCourante = null;
  $("fin-jeu").style.display = "none";
  $("btn-rejouer").disabled = true;
  afficherEcran("lobby");
});

socket.on("disconnect", () => {
  toast("Connexion au serveur perdue — recharge la page.");
});

// --- Les clics : chacun envoie UNE INTENTION, rien d'autre --------------------
// Règle D-026 : un clic sur une zone = position COMPLÈTE.
//   zone d'attente  -> choisirEquipe("neutre")            (rôle conservé, S9)
//   blue agents     -> choisirEquipe("blue") + role "agent"
//   blue espions    -> choisirEquipe("blue") + role "espion"
//   red agents      -> choisirEquipe("red")  + role "agent"
//   red espions     -> choisirEquipe("red")  + role "espion"
// La page ne « devine » pas : elle lit le data-zone de la zone cliquée.

const ZONES = {
  "attente":       { equipe: "neutre", role: null },
  "blue-agents":   { equipe: "blue",   role: "agent" },
  "blue-espions":  { equipe: "blue",   role: "espion" },
  "red-agents":    { equipe: "red",    role: "agent" },
  "red-espions":   { equipe: "red",    role: "espion" },
};

function placer(zoneNom) {
  const z = ZONES[zoneNom];
  if (!z) return; // zone inconnue : on ne fait rien (UI-1)
  // Si le rôle ne change pas, on n'envoie QUE le changement d'équipe :
  // une intention par chose, comme le serveur le veut.
  const moi = dernierLobby && dernierLobby.joueurs.find((j) => j.id === socket.id);
  const roleChange = z.role && moi && moi.role !== z.role;
  if (roleChange)
    socket.emit("choisirRole", { role: z.role }, (rep) => {
      if (!rep.ok) toast(rep.message);
    });
  socket.emit("choisirEquipe", { equipe: z.equipe }, (rep) => {
    if (!rep.ok) toast(rep.message);
  });
}

// Chaque .zone porte son nom dans data-zone : UN seul écouteur, pas cinq.
document.querySelectorAll(".zone").forEach((zoneEl) => {
  zoneEl.addEventListener("click", () => placer(zoneEl.getAttribute("data-zone")));
});

// --- Prêt : global, en bas à gauche, réversible (D-018) ------------------------

$("btn-prete").addEventListener("click", () => {
  const moi = dernierLobby && dernierLobby.joueurs.find((j) => j.id === socket.id);
  const valeur = moi ? !moi.prete : true;
  socket.emit("setPrete", { prete: valeur }, (rep) => {
    if (!rep.ok) toast(rep.message);
  });
});

// --- Lancer : le bouton est actif SEUL quand le serveur dit peutLancer.ok ------

$("btn-lancer").addEventListener("click", () => {
  socket.emit("lancer", {}, (rep) => {
    if (!rep.ok) toast(rep.message);
  });
});

// --- L'écran d'entrée -----------------------------------------------------------

function monNom() {
  const n = $("nom").value.trim();
  if (!n) return null;
  return n;
}

$("btn-creer").addEventListener("click", () => {
  const nom = monNom();
  if (!nom) return toast("Entre ton nom d'abord.");
  socket.emit("creerSalle", { nom }, (rep) => {
    if (!rep.ok) toast(rep.message);
  });
});

$("btn-rejoindre").addEventListener("click", () => {
  const nom = monNom();
  if (!nom) return toast("Entre ton nom d'abord.");
  const code = $("code-rejoindre").value.trim();
  if (!code) return toast("Entre le code de la salle.");
  socket.emit("rejoindreSalle", { code, nom }, (rep) => {
    if (!rep.ok) toast(rep.message);
  });
});

$("btn-copier").addEventListener("click", () => {
  const code = $("code-salle").textContent;
  navigator.clipboard.writeText(code).then(
    () => toast("Code " + code + " copié !"),
    () => toast("Code : " + code)
  );
});
