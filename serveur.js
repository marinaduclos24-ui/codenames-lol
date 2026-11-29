// ============================================================================
//  Codenames LoL — Phase 2.2 — Serveur : salles + lobby
// ----------------------------------------------------------------------------
//  Spec : carnet de bord, section 9 (R1, R2, R3, R4) + D-018.
//
//  R1 — SERVEUR AUTORITAIRE (le juge) : le client (ici : les robots de
//  test ; plus tard : le navigateur) ne décide de rien. Il envoie des
//  INTENTIONS, le serveur les vérifie, met à jour l'état, puis re-diffuse
//  l'état complet du lobby à TOUS les joueurs de la salle.
//
//  Protocole client -> serveur (chacun reçoit une réponse { ok, message? }) :
//    "creerSalle"     { nom }
//    "rejoindreSalle" { code, nom }
//    "choisirEquipe"  { equipe }   // "blue" | "red" | "neutre" (retour en zone d'attente, D-026)
//    "choisirRole"    { role }     // "espion" | "agent"
//    "setPrete"       { prete }    // true | false (réversible, D-018)
//    "lancer"         {}           // hôte uniquement
//    "donnerIndice"   { mot, nombre }   // espions de l'équipe au tour (R6)
//    "selectionner"   { idTuile }       // agents de l'équipe au tour (R6)
//    "rejouer"        {}                // n'importe qui, en fin de partie (D-022)
//
//  Protocole serveur -> client :
//    "lobby"          { code, etat, joueurs: [{id, nom, equipe, role, prete, host}],
//                       peutLancer: { ok, motif } }
//    "partieDemarree" { code }     // signal simple (compat 2.2, conservé)
//    "partie"         VUE PAR JOUEUR (R5) : le plateau public + les couleurs
//                       secrètes servies AUX SEULS ESPIONS de l'équipe au tour.
//    "partieTerminee" { motif, code }   // R7/D-021 : déconnexion en partie
//    "retourLobby"    { code }     // D-022 : rejouer = retour au lobby
//    "salleFermee"    { motif }    // l'hôte a quitté le lobby
//
//  Micro-décisions de la 2.2 (signalées à Marina pour validation) :
//    M1 : au lobby, un joueur sans équipe (encore) n'est compté nulle part.
//    M2 : si l'HÔTE quitte le lobby, la salle est fermée (simple en v1).
//    M3 : si un autre joueur quitte, il est retiré et le lobby re-diffusé.
//    M4 : les noms de joueurs en double sont tolérés (parké pour plus tard).
//  Micro-décision de la 2.3 (signalée à Marina pour validation) :
//    M5 : pas de re-rejoindre en cours de partie (simple en v1 : comme M2,
//         une déconnexion en partie = fin pour tous, pas de reconnexion).
// ============================================================================

const { Server } = require("socket.io");
const express = require("express");
const http = require("http");
const fs = require("fs");
const path = require("path");
// 2.3 : le moteur du tour, JUGE de la partie (0 ligne modifiée, Phase 1.3).
const moteur = require("./moteur-tour.js");

const PORT = process.env.PORT || 3000;
// 4 lettres majuscules, sans I ni O (ambigus avec 1 et 0) — R2.
const LETTRES = "ABCDEFGHJKLMNPRSTUVWXYZ";
const JMIN = 4, JMAX = 8; // R2 : 4 <= joueurs <= 8

// --- État en RAM (D-023 : pas de base de données en v1) ----------------------
const salles = new Map(); // code -> salle

function codeAleatoire() {
  for (let essai = 0; essai < 100; essai++) {
    let c = "";
    for (let i = 0; i < 4; i++)
      c += LETTRES[Math.floor(Math.random() * LETTRES.length)];
    if (!salles.has(c)) return c;
  }
  throw new Error("BUG DÉTECTÉ : 100 codes essayés sans code libre (impossible).");
}

function compteEquipes(salle) {
  const c = {
    blue: { total: 0, espions: 0, agents: 0 },
    red:  { total: 0, espions: 0, agents: 0 },
  };
  for (const j of salle.joueurs) {
    if (c[j.equipe] === undefined) continue; // M1 : sans équipe = non compté
    c[j.equipe].total++;
    if (j.role === "espion") c[j.equipe].espions++;
    else c[j.equipe].agents++;
  }
  return c;
}

// R4 : les 5 conditions, dans un ordre lisible.
function peutLancer(salle) {
  const n = salle.joueurs.length;
  if (n < JMIN || n > JMAX)
    return { ok: false, motif: "Il faut entre " + JMIN + " et " + JMAX + " joueurs (actuellement " + n + ")." };
  if (!salle.joueurs.every((j) => j.prete))
    return { ok: false, motif: "Tous les joueurs doivent être prêts." };
  const c = compteEquipes(salle);
  for (const eq of ["blue", "red"]) {
    if (c[eq].total < 1)
      return { ok: false, motif: "Chaque équipe doit avoir au moins 1 joueur (Red Side ou Blue Side est vide)." };
    if (c[eq].espions < 1)
      return { ok: false, motif: "Chaque équipe doit avoir au moins 1 espion." };
    if (c[eq].agents < 1)
      return { ok: false, motif: "Chaque équipe doit avoir au moins 1 agent." };
  }
  return { ok: true, motif: "" };
}

function lobbyPayload(salle) {
  return {
    code: salle.code,
    etat: salle.etat,
    joueurs: salle.joueurs.map((j) => ({
      id: j.id, nom: j.nom, equipe: j.equipe, role: j.role, prete: j.prete, host: j.host,
    })),
    peutLancer: peutLancer(salle),
  };
}

function diffuserLobby(io, salle) {
  io.to(salle.code).emit("lobby", lobbyPayload(salle));
}

// --- Partie — 2.3 : service des informations (R5/D-019) ---------------------------

// VUE PAR JOUEUR : les 25 mots sont PUBLICS (R5) ; les 25 couleurs sont
// SECRÈTES et servies aux seuls ESPIONS de l'équipe au tour (R5/D-019).
// Une couleur ne devient publique qu'à la RÉVÉLATION d'une tuile.
// Personne d'autre ne reçoit de couleur : c'est LE secret du jeu, et
// test-partie.js le re-vérifie sur CHAQUE vue reçue, à chaque étape.
// D-032 : QUI peut agir selon l'etat. INDICE -> l'espion de l'equipe au tour ;
// SELECTION -> les agents de l'equipe au tour (un ou plusieurs) ; FIN -> aucun.
// Le resultat est PUBLIC : l'equipe et le role de chacun sont visibles au lobby.
function nomActifs(salle) {
  const p = salle.partie;
  if (p.etat === "INDICE")
    return salle.joueurs
      .filter((j) => j.equipe === p.equipeATour && j.role === "espion")
      .map((j) => j.nom);
  if (p.etat === "SELECTION")
    return salle.joueurs
      .filter((j) => j.equipe === p.equipeATour && j.role === "agent")
      .map((j) => j.nom);
  return [];
}

function vuePartieJoueur(salle, j) {
  const p = salle.partie;
  const voitCouleurs = j.role === "espion"; // D-028 : les DEUX espions voient les couleurs, tout le temps
  return {
    code: salle.code,
    nom: j.nom,
    equipe: j.equipe,
    role: j.role,
    etat: p.etat,                          // "INDICE" | "SELECTION" | "FIN"
    equipeATour: p.equipeATour,
    couleur9: p.couleur9,
    objectif: p.objectif,
    score: {
      blue: moteur.motsReveles(p, "blue"),
      red: moteur.motsReveles(p, "red"),
    },
    indiceActif: p.indiceActif,            // PUBLIC (R5) : {equipe, mot, nombre} ou null
    bonnesDuTour: p.bonnesDuTour,          // PUBLIC,
    historique: p.historique,              // PUBLIC (Leçon 3) : journal indice/selection/revele/fin
    plateau: p.plateau.map((t) => ({
      id: t.id,
      mot: t.mot,                          // PUBLIC (R5)
      revelee: t.revelee,
      couleur: t.revelee || voitCouleurs ? t.couleur : null,
    })),
    fin: p.fin,                            // null jusqu'à la fin, puis {vainqueur, raison}
    resume: moteur.resumer(p),
    estEspionATour: j.role === "espion" && j.equipe === p.equipeATour,  // QUI peut donner l'indice (un seul)
    voitCouleurs,                          // D-028 : vrai pour les 2 espions, false pour les agents
    estAgentATour: j.role === "agent" && j.equipe === p.equipeATour,
    actifs: nomActifs(salle),          // D-032 : noms PUBLICS de ceux qui peuvent agir (vide si FIN)
  };
}

function diffuserPartie(io, salle) {
  // Une vue DIFFÉRENTE pour chaque joueur (le secret y est découpé).
  for (const j of salle.joueurs)
    io.to(j.id).emit("partie", vuePartieJoueur(salle, j));
}

function finirPourTous(io, salle, motif) {
  // R7/D-021 : toute déconnexion EN PARTIE = fin pour tout le monde.
  // Simple en v1 : la salle est détruite, pas de re-rejoindre, pas de reconnexion.
  for (const j of salle.joueurs)
    io.to(j.id).emit("partieTerminee", { motif, code: salle.code });
  salles.delete(salle.code);
}

// 2.4 (UI-3) : le MÊME serveur sert aussi la page web (public/) et le
// script client Socket.io (/socket.io/socket.io.js).
// Protocole 2.2/2.3 : 0 ligne modifiée. Moteur : 0 ligne.
const app = express();
app.use(express.static(path.join(__dirname, "public")));
const io = new Server(http.createServer(app).listen(PORT));

function trouverJoueur(socket) {
  const salle = salles.get(socket.data.code);
  if (!salle) return null;
  const j = salle.joueurs.find((x) => x.id === socket.id);
  if (!j) return null;
  return { salle, j };
}

io.on("connection", (socket) => {

  // --- Créer une salle (le créateur = hôte, R2) --------------------------------
  socket.on("creerSalle", (d, ack) => {
    ack = ack || (() => {});
    if (socket.data.code)
      return ack({ ok: false, message: "Tu es déjà dans une salle." });
    const code = codeAleatoire();
    const salle = {
      code,
      etat: "LOBBY",
      joueurs: [{
        id: socket.id,
        nom: String(d && d.nom || "Joueur"),
        equipe: null,          // M1 : choisie dans le lobby
        role: "agent",         // D-018 : rôle libre, changeable
        prete: false,
        host: true,            // R2 : le créateur est l'hôte
      }],
    };
    salles.set(code, salle);
    socket.data.code = code;
    socket.join(code);
    ack({ ok: true, code });       // ack d'abord, diffusion après (ordre fiable)
    diffuserLobby(io, salle);
  });

  // --- Rejoindre une salle -------------------------------------------------------
  socket.on("rejoindreSalle", (d, ack) => {
    ack = ack || (() => {});
    if (socket.data.code)
      return ack({ ok: false, message: "Tu es déjà dans une salle." });
    const code = String(d && d.code || "").toUpperCase();
    const salle = salles.get(code);
    if (!salle)
      return ack({ ok: false, message: "Aucune salle avec le code " + code + "." });
    if (salle.etat !== "LOBBY")
      return ack({ ok: false, message: "La partie a déjà démarré." });
    if (salle.joueurs.length >= JMAX)
      return ack({ ok: false, message: "Salle complète : " + JMAX + " joueurs maximum." });
    salle.joueurs.push({
      id: socket.id,
      nom: String(d && d.nom || "Joueur"),
      equipe: null,
      role: "agent",
      prete: false,
      host: false,
    });
    socket.data.code = code;
    socket.join(code);
    ack({ ok: true, code });
    diffuserLobby(io, salle);
  });

  // --- Choisir (ou changer) son équipe — D-018 : libre tant que lobby ------------
  socket.on("choisirEquipe", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    if (r.salle.etat !== "LOBBY")
      return ack({ ok: false, message: "La partie a déjà démarré : trop tard pour changer." });
    if (!d || (d.equipe !== "blue" && d.equipe !== "red" && d.equipe !== "neutre"))
      return ack({ ok: false, message: "Équipe inconnue (blue, red ou neutre)." });
    r.j.equipe = d.equipe === "neutre" ? null : d.equipe;
    ack({ ok: true });
    diffuserLobby(io, r.salle);
  });

  // --- Choisir (ou changer) son rôle — D-018 --------------------------------------
  socket.on("choisirRole", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    if (r.salle.etat !== "LOBBY")
      return ack({ ok: false, message: "La partie a déjà démarré : trop tard pour changer." });
    if (!d || (d.role !== "espion" && d.role !== "agent"))
      return ack({ ok: false, message: "Rôle inconnu (espion ou agent)." });
    r.j.role = d.role;
    ack({ ok: true });
    diffuserLobby(io, r.salle);
  });

  // --- Prêt / pas prêt — D-018 : réversible ----------------------------------------
  socket.on("setPrete", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    if (r.salle.etat !== "LOBBY")
      return ack({ ok: false, message: "La partie a déjà démarré." });
    r.j.prete = !!(d && d.prete);
    ack({ ok: true });
    diffuserLobby(io, r.salle);
  });

  // --- Lancement — R4 : hôte uniquement, 5 conditions ------------------------------
  socket.on("lancer", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    if (r.salle.etat !== "LOBBY")
      return ack({ ok: false, message: "La partie a déjà démarré." });
    if (!r.j.host)
      return ack({ ok: false, message: "Seul l'hôte peut lancer la partie." });
    const p = peutLancer(r.salle);
    if (!p.ok) return ack({ ok: false, message: p.motif });
    // 2.3 : la vraie partie démarre.
    // (1) Moteur : tirage du plateau + couleur 9 via generer-plateau.js
    //      (0 ligne modifiée) et moteur.creerPartie(pool).
    // (2) Le lobby est verrouillé, le plateau et le secret sont servis
    //      (diffuserPartie, R5) — plus de « lobby » pendant la partie.
    const pool = fs
      .readFileSync(path.join(__dirname, "mots.txt"), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    r.salle.partie = moteur.creerPartie(pool);
    r.salle.etat = "PARTIE";
    ack({ ok: true, message: "Partie démarrée !" });
    diffuserLobby(io, r.salle);
    io.to(r.salle.code).emit("partieDemarree", { code: r.salle.code });
    diffuserPartie(io, r.salle);
  });

  // --- Partie — 2.3 : permissions (R6/D-020) + rejouer (D-022) ---------------------
  // Le moteur est le JUGE : le serveur vérifie seulement QUI parle,
  // et re-diffuse l'état si l'action est acceptée. Un refus n'a JAMAIS
  // d'effet sur la partie (D-016).

  socket.on("donnerIndice", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    const p = r.salle.partie;
    if (!p) return ack({ ok: false, message: "Il n'y a pas de partie en cours." });
    if (p.etat === "FIN") return ack({ ok: false, message: "La partie est terminée." });
    if (r.j.role !== "espion")
      return ack({ ok: false, message: "Seul un espion peut donner un indice (D-020)." });
    if (r.j.equipe !== p.equipeATour)
      return ack({ ok: false, message: "Ce n'est pas le tour de ton équipe." });
    if (p.etat !== "INDICE")
      return ack({ ok: false, message: "L'indice est déjà donné : c'est le moment de sélectionner." });
    const rep = moteur.donnerIndice(p, d && d.mot, d && d.nombre);
    if (!rep.ok) return ack({ ok: false, message: rep.message }); // D-016 : sans effet
    ack({ ok: true, message: rep.message });
    diffuserPartie(io, r.salle);
  });

  socket.on("selectionner", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    const p = r.salle.partie;
    if (!p) return ack({ ok: false, message: "Il n'y a pas de partie en cours." });
    if (p.etat === "FIN") return ack({ ok: false, message: "La partie est terminée." });
    if (r.j.role !== "agent")
      return ack({ ok: false, message: "Un espion ne sélectionne jamais (D-020)." });
    if (r.j.equipe !== p.equipeATour)
      return ack({ ok: false, message: "Ce n'est pas le tour de ton équipe." });
    if (p.etat !== "SELECTION")
      return ack({ ok: false, message: "Il faut d'abord l'indice de ton espion." });
    const rep = moteur.selectionner(p, d && d.idTuile);
    if (!rep.ok) return ack({ ok: false, message: rep.message }); // D-016 : sans effet
    ack({ ok: true, message: rep.message });
    diffuserPartie(io, r.salle);
  });

  socket.on("rejouer", (d, ack) => {
    ack = ack || (() => {});
    const r = trouverJoueur(socket);
    if (!r) return ack({ ok: false, message: "Tu n'es pas dans une salle." });
    if (!r.salle.partie) return ack({ ok: false, message: "Il n'y a pas de partie en cours." });
    if (r.salle.partie.etat !== "FIN")
      return ack({ ok: false, message: "La partie n'est pas terminée." });
    // D-022 : rejouer = retour au lobby. Équipes et rôles sont CONSERVÉS,
    // tout le monde doit se mettre prêt à nouveau pour relancer.
    r.salle.partie = null;
    r.salle.etat = "LOBBY";
    for (const j of r.salle.joueurs) j.prete = false;
    ack({ ok: true, message: "Retour au lobby !" });
    diffuserLobby(io, r.salle);
    io.to(r.salle.code).emit("retourLobby", { code: r.salle.code });
  });

  // --- Déconnexion — M2 / M3 (lobby) + R7/D-021 (partie) ----------------------------
  socket.on("disconnect", () => {
    const code = socket.data.code;
    if (!code || !salles.has(code)) return;
    const salle = salles.get(code);
    const idx = salle.joueurs.findIndex((j) => j.id === socket.id);
    if (idx === -1) return;
    // R7/D-021 : EN PARTIE, toute déconnexion = fin pour TOUT LE MONDE.
    if (salle.etat === "PARTIE") {
      finirPourTous(io, salle, "Un joueur s'est déconnecté : la partie est annulée.");
      return;
    }
    const etaitHote = salle.joueurs[idx].host;
    salle.joueurs.splice(idx, 1);
    if (salle.joueurs.length === 0) {
      salles.delete(code);                       // salle vide
    } else if (etaitHote) {
      for (const j of salle.joueurs)              // M2 : hôte parti = fermeture
        io.to(j.id).emit("salleFermee", { motif: "L'hôte a quitté la salle : la partie est fermée." });
      salles.delete(code);
    } else {
      diffuserLobby(io, salle);                   // M3 : retrait simple
    }
  });
});

io.of("/").on("error", (e) => {
  console.error("Erreur serveur :", e.message);
});
process.on("uncaughtException", (e) => {
  console.error("BUG DÉTECTÉ (exception non gérée) :", e);
  process.exit(1);
});
console.log("Serveur lobby Codenames LoL : port " + PORT);
