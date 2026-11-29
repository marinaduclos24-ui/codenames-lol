// ============================================================================
//  Codenames LoL — 2.4 — test « faux-navigateur »
// ----------------------------------------------------------------------------
//  Fait tourner public/client.js DANS Node (pas de vrai navigateur) avec un
//  DOM factice, et vérifie la LOGIQUE de la page :
//    UI-1  la page ne décide de rien : un clic = une INTENTION au serveur,
//          un refus est affiché tel quel (D-016) ;
//    UI-2  le lobby v2 (D-026) : un clic sur une zone = position complète
//          (équipe + rôle), badge « Toi » (S10), badge « Hôte », N/8,
//          Prêt global bas gauche, « Lancer » actif seulement si
//          peutLancer.ok, « Copier », fin de partie (UI-4).
//
//  Le DOM factice est volontairement MINIMAL : il contient seulement ce que
//  la page demande. La structure (les zones, les boutons) vit dans
//  public/index.html : la page y lit les ids.
//
//  Commande : node test-faux-navigateur.js   (ou npm test)
// ============================================================================

let ok = 0, ko = 0;
function check(cond, label) {
  if (cond) { ok++; console.log("  OK  " + label); }
  else      { ko++; console.log("  KO  " + label); }
}

// --- DOM factice minimal -------------------------------------------------------
const elements = {};
function element(id) {
  if (!elements[id]) {
    const el = {
      id,
      textContent: "",
      innerHTML: "",
      value: "",
      disabled: false,
      style: {},
      listeners: {},
      classes: new Set(id === "ecran-entree" ? ["ecran", "visible"] : ["ecran"]),
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
      appendChild(jeton) {
        // Le jeton = badges en <span> + le nom. Pour retrouver le joueur
        // par son NOM, je retire les badges avant d'archiver la pastille
        // sous la clé « _jeton:<nom> », avec sa zone d'origine (_parent).
        const nom = jeton.innerHTML
          .replace(/<span class="badge[^>]*>[^<]*<\/span>/g, "")
          .trim();
        jeton._parent = id;
        elements["_jeton:" + nom] = jeton;
      },
      getAttribute: () => null,
    };
    el.classList = {
      toggle: (nom, force) => (force ? el.classes.add(nom) : el.classes.delete(nom)),
      contains: (nom) => el.classes.has(nom),
    };
    elements[id] = el;
  }
  return elements[id];
}

// document.querySelectorAll(".zone") : les 5 zones du lobby, dans l'ordre
// de index.html. Chacune porte son nom dans data-zone (comme le vrai HTML).
const zonesDOM = ["attente", "blue-agents", "blue-espions", "red-agents", "red-espions"].map((z) => {
  const el = {
    z,
    listeners: {},
    classes: new Set(["zone"]),
    addEventListener(evt, fn) { this.listeners[evt] = fn; },
    getAttribute(n) { return n === "data-zone" ? z : null; },
  };
  el.classList = {
    toggle: (nom, force) => (force ? el.classes.add(nom) : el.classes.delete(nom)),
    contains: (nom) => el.classes.has(nom),
  };
  return el;
});

global.document = {
  getElementById: element,
  querySelectorAll: (sel) => (sel === ".zone" ? zonesDOM : []),
  createElement: () => ({ className: "", innerHTML: "" }),
};
Object.defineProperty(global, "navigator", { value: { clipboard: { writeText: () => Promise.resolve() } }, configurable: true });

// --- Socket.io factice : capture les INTENTIONS de la page ---------------------
const emissions = [];
let leSocket = null;
global.io = () => {
  leSocket = {
    id: "MOI-123", // mon identifiant : le serveur l'envoie dans le lobby (S10)
    listeners: {},
    on(evt, fn) { this.listeners[evt] = fn; },
    emit(evt, d, cb) { emissions.push({ evt, d, cb }); return this; },
  };
  return leSocket;
};

require("./public/client.js"); // la page est « chargée »

// Un lobby réaliste : 4 joueurs (dont moi + l'hôte), tous en attente.
function lobbyDeBase() {
  return {
    code: "ABCD",
    etat: "LOBBY",
    joueurs: [
      { id: "HOTE-1", nom: "Alice", equipe: null, role: "agent", prete: false, host: true },
      { id: "MOI-123", nom: "Marina", equipe: null, role: "agent", prete: false, host: false },
      { id: "AUTRE", nom: "Bob", equipe: null, role: "agent", prete: false, host: false },
      { id: "X", nom: "Chloe", equipe: null, role: "agent", prete: false, host: false },
    ],
    peutLancer: { ok: false, motif: "Tous les joueurs doivent être prêts." },
  };
}

(async () => {
  console.log("── Faux-navigateur : écran d'entrée + lobby v2 ──");

  // Écouteurs présents.
  check(typeof leSocket.listeners["lobby"] === "function", "la page écoute « lobby »");
  check(typeof leSocket.listeners["salleFermee"] === "function", "la page écoute « salleFermee »");
  check(typeof leSocket.listeners["partieTerminee"] === "function", "la page écoute « partieTerminee »");

  // 1) Clic sur une zone AVANT d'avoir un lobby : la page TRANSMET quand même
  //    l'intention — le serveur est le JUGE (il répond « Tu n'es pas dans une
  //    salle. »). Dans un vrai navigateur une zone masquée n'est pas cliquable.
  const nEm0 = emissions.length;
  zonesDOM[1].listeners["click"]();
  check(emissions.length === nEm0 + 1, "clic zone sans lobby : intention transmise (le serveur juge)");
  emissions[nEm0].cb({ ok: false, message: "Tu n'es pas dans une salle." });
  check(element("toast").textContent === "Tu n'es pas dans une salle.", "refus sans lobby : message du serveur tel quel");

  // 2) L'écran d'entrée : sans nom, créer/rejoindre = pas d'intention.
  const nEm1 = emissions.length;
  element("nom").value = "   ";
  element("btn-creer").listeners["click"]();
  element("btn-rejoindre").listeners["click"]();
  check(emissions.length === nEm1, "créer/rejoindre sans nom : RIEN envoyé");
  check(element("toast").textContent === "Entre ton nom d'abord.", "sans nom : message d'aide affiché");

  // 3) Rejoindre sans code = rien ; avec nom + code = UNE intention.
  element("code-rejoindre").value = "";
  element("nom").value = "Marina";
  element("btn-rejoindre").listeners["click"]();
  check(emissions.length === nEm1, "rejoindre sans code : RIEN envoyé");
  element("code-rejoindre").value = "abcd";
  element("btn-rejoindre").listeners["click"]();
  check(emissions.length === nEm1 + 1, "rejoindre avec code : UNE intention");
  const emR = emissions[emissions.length - 1];
  check(emR.evt === "rejoindreSalle" && emR.d.code === "abcd", "code envoyé TEL QUEL (c'est le serveur qui met en majuscules)");
  check(emR.d.nom === "Marina", "nom envoyé tel quel : « Marina »");
  emR.cb({ ok: false, message: "Aucune salle avec le code ABCD." });
  check(element("toast").textContent === "Aucune salle avec le code ABCD.", "refus : message du serveur tel quel (D-016)");
  check(element("toast").style.display === "block", "refus : le toast est AFFICHÉ");

  // 4) Créer avec nom = UNE intention « creerSalle ».
  element("btn-creer").listeners["click"]();
  const emC = emissions[emissions.length - 1];
  check(emC.evt === "creerSalle" && emC.d.nom === "Marina", "créer : UNE intention « creerSalle {nom} »");
  emC.cb({ ok: true, code: "ABCD" });
  check(emissions.length === nEm1 + 2, "créer réussi : le serveur répond, la page n'ajoute RIEN (UI-1)");

  // --- Le lobby arrive du serveur : la page SE REDessin -----------------------
  const L = lobbyDeBase();
  L.joueurs[0].equipe = "blue";  L.joueurs[0].role = "agent";  // Alice -> blue agents
  L.joueurs[1].equipe = "blue";  L.joueurs[1].role = "espion"; // Moi   -> blue espions
  L.joueurs[1].prete = true;                          // Moi je suis prêt(e)
  L.joueurs[2].equipe = "red";   L.joueurs[2].role = "agent";  // Bob   -> red agents
  leSocket.listeners["lobby"](L);

  check(element("ecran-lobby").classList.contains("visible") && !element("ecran-entree").classList.contains("visible"), "événement « lobby » : écran lobby visible, écran d'entrée masqué");
  check(element("code-salle").textContent === "ABCD", "code de la salle affiché : « ABCD »");
  check(element("nb-joueurs").textContent === "4 / 8 joueurs", "compteur affiché : « 4 / 8 joueurs »");

  // Jetons : un jeton par joueur, dans SA zone.
  const jAlice = elements["_jeton:Alice"], jMoi = elements["_jeton:Marina"],
        jBob = elements["_jeton:Bob"], jChloe = elements["_jeton:Chloe"];
  check(!!jAlice && jAlice._parent === "jetons-blue-agents", "jeton d'Alice dans la zone « blue agents »");
  check(!!jMoi && jMoi._parent === "jetons-blue-espions", "jeton de moi dans la zone « blue espions »");
  check(!!jBob && jBob._parent === "jetons-red-agents", "jeton de Bob dans la zone « red agents »");
  check(!!jChloe && jChloe._parent === "jetons-attente", "jeton de Chloé dans la zone d'attente");

  // Badges : « Toi » sur mon jeton (comparaison d'id, S10), « Hôte » sur Alice.
  check(jMoi.innerHTML.indexOf("badge-toi") !== -1 && jMoi.innerHTML.indexOf("Marina") !== -1, "mon jeton porte le badge « Toi » + mon nom");
  check(jAlice.innerHTML.indexOf("badge-hote") !== -1, "jeton d'Alice porte le badge « Hôte »");
  check(jBob.innerHTML.indexOf("badge") === -1, "jeton de Bob : aucun badge");

  // Ma zone est surlignée, les autres non.
  check(zonesDOM[2].classList.contains("choisie"), "ma zone (blue espions) est surlignée");
  check(!zonesDOM[0].classList.contains("choisie") && !zonesDOM[3].classList.contains("choisie"), "les autres zones ne sont pas surlignées");

  // Bas gauche / bas droite.
  check(element("btn-prete").textContent === "Prêt" && element("btn-prete").classList.contains("prete"), "bouton prêt : « Prêt » (je le suis) + style actif");
  check(element("btn-lancer").disabled === true, "« Lancer » est INACTIF (peutLancer.ok = false)");
  check(element("motif-lancer").textContent === "Tous les joueurs doivent être prêts.", "le MOTIF du serveur est affiché à côté de « Lancer »");

  // --- Les clics sur les zones : UNE INTENTION par chose -----------------------
  const nEm2 = emissions.length;
  zonesDOM[1].listeners["click"](); // blue agents : mon rôle (espion) change
  check(emissions.length === nEm2 + 2, "clic « blue agents » : 2 intentions (rôle change + équipe)");
  check(emissions[nEm2].evt === "choisirRole" && emissions[nEm2].d.role === "agent", "1ʳᵉ : « choisirRole {role:agent} »");
  check(emissions[nEm2 + 1].evt === "choisirEquipe" && emissions[nEm2 + 1].d.equipe === "blue", "2ᵉ : « choisirEquipe {equipe:blue} »");
  // Le serveur accepte et RE-DIFFUSE le lobby (comme dans la vraie vie).
  L.joueurs[1].equipe = "blue"; L.joueurs[1].role = "agent";
  leSocket.listeners["lobby"](L);

  const nEm3 = emissions.length;
  zonesDOM[3].listeners["click"](); // red agents : même rôle -> un seul message
  check(emissions.length === nEm3 + 1, "clic « red agents » : 1 intention seule (rôle inchangé)");
  check(emissions[nEm3].evt === "choisirEquipe" && emissions[nEm3].d.equipe === "red", "cette intention : « choisirEquipe {equipe:red} »");

  const nEm4 = emissions.length;
  zonesDOM[0].listeners["click"](); // attente : retour neutre
  check(emissions.length === nEm4 + 1 && emissions[nEm4].evt === "choisirEquipe" && emissions[nEm4].d.equipe === "neutre", "clic « attente » : « choisirEquipe {equipe:neutre} »");

  // Refus : le message du serveur est affiché TEL QUEL (D-016).
  const nEm5 = emissions.length;
  zonesDOM[4].listeners["click"](); // red espions : rôle change (espion)
  check(emissions.length === nEm5 + 2, "clic « red espions » : 2 intentions");
  emissions[nEm5].cb({ ok: false, message: "La partie a déjà démarré : trop tard pour changer." });
  check(element("toast").textContent === "La partie a déjà démarré : trop tard pour changer.", "refus de la zone : message du serveur tel quel");
  check(element("toast").style.display === "block", "refus de la zone : toast AFFICHÉ");

  // --- Prêt : bas gauche, global, réversible -----------------------------------
  element("btn-prete").listeners["click"]();
  const emPrete = emissions[emissions.length - 1];
  check(emPrete.evt === "setPrete" && emPrete.d.prete === false, "je suis prêt(e) -> le clic envoie setPrete {prete:false}");
  emPrete.cb({ ok: true });
  L.joueurs[1].prete = false;
  leSocket.listeners["lobby"](L); // le serveur re-diffuse : je ne suis plus prêt(e)
  check(element("btn-prete").textContent === "Pas prêt" && !element("btn-prete").classList.contains("prete"), "re-diffusion : bouton repasse à « Pas prêt »");
  check(element("motif-lancer").textContent === "Tous les joueurs doivent être prêts.", "motif « Lancer » : toujours le mot du serveur");

  // --- Lancer : UN message « lancer » ------------------------------------------
  const nEm6 = emissions.length;
  element("btn-lancer").listeners["click"]();
  const emLancer = emissions[emissions.length - 1];
  check(emissions.length === nEm6 + 1 && emLancer.evt === "lancer", "clic « Lancer » : UNE intention « lancer »");
  emLancer.cb({ ok: true, message: "Partie démarrée !" });
  leSocket.listeners["partieDemarree"]({ code: "ABCD" });
  check(element("ecran-partie").classList.contains("visible") && !element("ecran-lobby").classList.contains("visible"), "« partieDemarree » : écran partie visible, lobby masqué");

  // --- « Copier » : le code va dans le presse-papier ----------------------------
  element("btn-copier").listeners["click"]();
  await new Promise((r) => setTimeout(r, 50));
  check(element("toast").textContent === "Code ABCD copié !", "« Copier » : confirmation avec le code");

  // --- Fin de partie / fermeture de salle ----------------------------------------
  leSocket.listeners["salleFermee"]({ motif: "L'hôte a quitté la salle : la partie est fermée." });
  check(element("ecran-fin").classList.contains("visible") && element("fin-titre").textContent === "Salle fermée", "« salleFermee » : écran fin + titre « Salle fermée »");
  check(element("fin-motif").textContent === "L'hôte a quitté la salle : la partie est fermée.", "« salleFermee » : motif du serveur tel quel");
  leSocket.listeners["partieTerminee"]({ motif: "Un joueur s'est déconnecté : la partie est annulée." });
  check(element("fin-titre").textContent === "Connexion perdue", "« partieTerminee » : titre « Connexion perdue »");
  check(element("fin-motif").textContent === "Un joueur s'est déconnecté : la partie est annulée.", "« partieTerminee » : motif du serveur tel quel");
  leSocket.listeners["disconnect"]();
  check(element("toast").textContent === "Connexion au serveur perdue — recharge la page.", "« disconnect » : toast de déconnexion");

  console.log("\nFaux-navigateur : " + ok + " OK / " + ko + " KO");
  process.exit(ko > 0 ? 1 : 0);
})();
