// ==============================================================================
//  Codenames LoL — test-partie.js
// ----------------------------------------------------------------------------
//  Joue de VRAIES parties de bout en bout contre le VRAI serveur (port 4000),
//  avec 4 sockets réels (Alice/Dave = blue, Bob/Carol = red ; espions :
//  Alice, Bob ; agents : Dave, Carol). Là où test-moteur.js teste la logique
//  isolée et test-serveur.js le lobby, CE test vérifie la partie TELLE QUE
//  LES JOUEURS LA VOIENT, via les vues « partie » que le serveur envoie :
//
//    R5  Le secret des couleurs :
//        - les 25 mots du plateau sont publics pour tout le monde ;
//        - les couleurs ne sont servies qu'à l'espion de l'équipe AU TOUR ;
//        - dès qu'une tuile est RÉVÉLÉE, sa couleur devient publique ;
//        - indiceActif ({equipe, mot, nombre}) et bonnesDuTour sont publics.
//    R3  Une mauvaise sélection (neutre ou couleur adverse) : tour terminé.
//    R4  N bonnes : tour terminé, l'autre équipe a le tour.
//    R6  Victoire par assassin : l'équipe qui a sélectionné PERD.
//    R8  Victoire par tous ses mots révélés.
//    D-012 / D-020 : refus d'indice (mot du plateau, nombre hors bornes) et
//    refus de rôle (agent qui indice, espion qui sélectionne).
//
//  3 parties, dans la même salle (rejouer entre les deux). L'équipe qui
//  commence est la couleur9 (aléatoire) : chaque scénario suit DYNAMIQUEMENT
//  l'équipe au tour (v0.couleur9), jamais une équipe en dur.
//
//    J1  L'équipe de 1er tour révèle (objectif-1) mots ; l'autre équipe
//        révèle TOUS les siens (objectif 8) → elle GAGNE (R8) avant que la
//        première n'atteigne son 9e mot. Vérif du secret au début, au
//        milieu (tuile révélée publique) et à la fin.
//    J2  Garde-fous (D-012, D-020, tours, états), un tour N=2 (« continuez »
//        puis « N atteint »), un tour qui finit par une NEUTRE (R3), puis la
//        1re équipe complète ses mots pendant que la 2e ne touche que des
//        neutres → la 1re GAGNE (R8), score de la 2e = 0.
//    J3  L'espion au tour lit la couleur assassin, l'agent au tour la
//        sélectionne → l'équipe au tour PERD (R6), score 0-0.
//
//  Commande : node test-partie.js   (ou npm test)
// ==============================================================================

const fs = require("fs");
const { spawn } = require("child_process");
const ioClient = require("socket.io-client");

const PORT = 4000;
const URL_SRV = "http://localhost:" + PORT;

let ok = 0, ko = 0;
function check(cond, label) {
  if (cond) { ok++; console.log("  OK  " + label); }
  else      { ko++; console.log("  KO  " + label); }
}
function delai(ms) { return new Promise((r) => setTimeout(r, ms)); }

function clientSocket() {
  const s = ioClient(URL_SRV, { transports: ["websocket"] });
  const reg = {
    socket: s,
    lobby: [], partie: [], retourLobby: [],
  };
  s.on("lobby", (d) => reg.lobby.push(d));
  s.on("partie", (d) => reg.partie.push(d));
  s.on("retourLobby", (d) => reg.retourLobby.push(d));
  reg.creer = (nom) => new Promise((r) => s.emit("creerSalle", { nom }, (a) => r(a)));
  reg.rejoindre = (code, nom) =>
    new Promise((r) => s.emit("rejoindreSalle", { code, nom }, (a) => r(a)));
  reg.choisirEquipe = (e) => new Promise((r) => s.emit("choisirEquipe", { equipe: e }, (a) => r(a)));
  reg.choisirRole = (role) => new Promise((r) => s.emit("choisirRole", { role }, (a) => r(a)));
  reg.setPrete = (p) => new Promise((r) => s.emit("setPrete", { prete: p }, (a) => r(a)));
  reg.lancer = () => new Promise((r) => s.emit("lancer", {}, (a) => r(a)));
  reg.donnerIndice = (mot, nombre) =>
    new Promise((r) => s.emit("donnerIndice", { mot, nombre }, (a) => r(a)));
  reg.selectionner = (idTuile) =>
    new Promise((r) => s.emit("selectionner", { idTuile }, (a) => r(a)));
  reg.rejouer = () => new Promise((r) => s.emit("rejouer", {}, (a) => r(a)));
  reg.dernierePartie = () => (reg.partie.length ? reg.partie[reg.partie.length - 1] : null);
  reg.dernierLobby = () => (reg.lobby.length ? reg.lobby[reg.lobby.length - 1] : null);
  return reg;
}

// [alice (espion blue), dave (agent blue), bob (espion red), carol (agent red)]
const JOUEURS = [];
const ESPION = { blue: 0, red: 2 };
const AGENT = { blue: 1, red: 3 };

// Attends que les 4 vues « partie » satisfassent pred (3 s max).
// Retourne le tableau des 4 vues (ou null en cas de timeout).
function attendreVue(pred, ms) {
  ms = ms || 3000;
  const debut = Date.now();
  return new Promise((resolve) => {
    (function boucle() {
      const vues = JOUEURS.map((j) => j.dernierePartie());
      if (vues.every((v) => v && pred(v))) return resolve(vues);
      if (Date.now() - debut > ms) return resolve(null);
      setTimeout(boucle, 20);
    })();
  });
}

// L'équipe « eq » (qui est au tour) révèle 1 de SES tuiles : l'espion donne
// l'indice N=1, l'agent sélectionne la 1re tuile d'eq non révélée.
async function revelerUn(eq, label) {
  const espion = JOUEURS[ESPION[eq]];
  const agent = JOUEURS[AGENT[eq]];
  const avant = espion.dernierePartie().score[eq];
  const a = await espion.donnerIndice("indice-" + eq + "-" + avant, 1);
  check(a.ok === true, label + " : l'espion " + eq + " donne l'indice (N=1)");
  const v = espion.dernierePartie();
  const cible = v.plateau.find((t) => !t.revelee && t.couleur === eq);
  check(!!cible, label + " : l'espion " + eq + " voit bien une tuile " + eq + " non révélée");
  const b = await agent.selectionner(cible.id);
  // Si c'est le mot FINAL, le message est la VICTOIRE, pas « Bonne selection ».
  check(b.ok === true && (b.message.indexOf("Bonne selection") !== -1 || b.message.indexOf("GAGNE") !== -1),
    label + " : l'agent " + eq + " révèle N°" + cible.id + " (« " + cible.mot + " ») → bonne (ou victoire)");
  await attendreVue((x) => x.score[eq] === avant + 1);
}

// L'équipe « eq » (qui est au tour) touche 1 tuile NEUTRE → tour terminé (R3).
async function neutralUn(eq, label) {
  const espion = JOUEURS[ESPION[eq]];
  const agent = JOUEURS[AGENT[eq]];
  const a = await espion.donnerIndice("neutre-" + eq + "-" + avantGlobale(), 1);
  check(a.ok === true, label + " : l'espion " + eq + " donne l'indice (N=1)");
  const v = espion.dernierePartie();
  const cible = v.plateau.find((t) => !t.revelee && t.couleur === "neutral");
  check(!!cible, label + " : l'espion " + eq + " voit une tuile NEUTRE");
  const b = await agent.selectionner(cible.id);
  check(b.ok === true && b.message.indexOf("mauvaise selection") !== -1,
    label + " : l'agent révèle la NEUTRE → « mauvaise selection » (R3)");
  await attendreVue((x) => x.plateau.find((t) => t.id === cible.id).revelee === true);
}
let compteur = 0;
function avantGlobale() { return ++compteur; }

(async () => {
  console.log("Lancement du serveur de test (port " + PORT + ")...");
  const srv = spawn("node", ["serveur.js"], {
    cwd: __dirname,
    env: Object.assign({}, process.env, { PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  srv.stdout.on("data", () => {});
  srv.stderr.on("data", () => {});
  await delai(700);

  // --- 4 joueurs : 1 espion + 1 agent par équipe ----------------------------
  const alice = clientSocket();
  const ackA = await alice.creer("Alice");
  await delai(60);
  const dave = clientSocket();
  await dave.rejoindre(ackA.code, "Dave");
  const bob = clientSocket();
  await bob.rejoindre(ackA.code, "Bob");
  const carol = clientSocket();
  await carol.rejoindre(ackA.code, "Carol");
  await delai(100);
  JOUEURS.push(alice, dave, bob, carol);
  await alice.choisirEquipe("blue"); await alice.choisirRole("espion");
  await dave.choisirEquipe("blue");  await dave.choisirRole("agent");
  await bob.choisirEquipe("red");    await bob.choisirRole("espion");
  await carol.choisirEquipe("red");  await carol.choisirRole("agent");
  for (const j of JOUEURS) await j.setPrete(true);
  await delai(100);
  const ackGo = await alice.lancer();
  check(ackGo.ok === true && ackGo.message === "Partie démarrée !",
    "J1 lancée : 4 joueurs, 1 espion + 1 agent par équipe");
  const vues0 = await attendreVue((x) => x.etat === "INDICE" && x.fin === null);
  check(!!vues0, "les 4 vues de départ sont reçues");
  const v0 = vues0[0];
  check(Array.isArray(v0.actifs) && v0.actifs.length === 1,
    "D-032 vue démarrée : champ actifs présent, exactement 1 nom (l’espion au tour)");

  // ------------------------------------------------------------------ J1
  console.log("\nJ1 — Le secret des couleurs (R5) + victoire R8");
  check(v0.equipeATour === v0.couleur9, "l'équipe qui commence est celle de la couleur9");
  check(v0.objectif[v0.couleur9] === 9 && v0.objectif[v0.couleur9 === "blue" ? "red" : "blue"] === 8,
    "objectifs : 9 pour la 1re équipe, 8 pour la 2e");
  check(v0.indiceActif === null && v0.bonnesDuTour === 0 && v0.score.blue === 0 && v0.score.red === 0,
    "indiceActif null, bonnesDuTour 0, score 0-0");
  check(v0.plateau.length === 25 && v0.plateau.every((t, i) => t.id === i + 1),
    "25 tuiles, ids 1 à 25");
  const couleursVues = [];
  for (let i = 0; i < 4; i++) {
    const v = vues0[i];
    check(v.plateau.length === 25 && v.plateau.every((t) => typeof t.mot === "string" && t.mot.length > 0 && !t.revelee),
      "25 mots PUBLICS, aucune tuile révélée (" + v.nom + ")");
    const n = v.plateau.filter((t) => t.couleur !== null).length;
    const doit = v.role === "espion"; // D-028 : les 2 espions voient les couleurs, tout le temps
    check(n === (doit ? 25 : 0),
      (doit ? "l'espion de l'équipe au tour voit les 25 couleurs" : "le joueur ne voit AUCUNE couleur")
      + " — " + v.nom);
    couleursVues.push(n);
  }
  check(couleursVues.filter((n) => n === 25).length === 2,
    "EXACTEMENT 2 joueurs voient les couleurs au début : les 2 espions (D-028)");

  // D-032 : la vue contient "actifs" = NOMS de ceux qui peuvent agir.
  // En INDICE : exactement 1 nom = l'espion de l'équipe au tour.
  // C'est la MÊme liste pour TOUS les joueurs (chacun voit qui agit).
  const espionDuTour = vues0.filter((v) => v.role === "espion" && v.equipe === v.equipeATour);
  check(espionDuTour.length === 1, "D-032 préalable : exactement 1 espion pour l'équipe au tour");
  const nomActifAttendu = espionDuTour[0].nom;
  for (let i = 0; i < 4; i++) {
    const v = vues0[i];
    check(Array.isArray(v.actifs) && v.actifs.length === 1 && v.actifs[0] === nomActifAttendu,
      "D-032 actifs (INDICE) : [" + nomActifAttendu + "] vu par " + v.nom);
  }

  // La 1re équipe révèle (objectif-1) mots ; la 2e révèle TOUS les siens.
  const eqF = v0.couleur9, eqS = eqF === "blue" ? "red" : "blue";
  const objF = v0.objectif[eqF], objS = v0.objectif[eqS];
  let tours = 0, midFait = false;
  while (true) {
    const v = JOUEURS[0].dernierePartie();
    if (v.fin) break;
    tours++;
    if (tours > 40) { ko++; console.log("  KO  J1 : boucle sans fin (état : " + v.etat + ")"); break; }
    if (v.equipeATour === eqF) {
      check(v.score[eqF] < objF - 1, "la 1re équipe ne révèle que (objectif-1) = " + (objF - 1) + " mots");
      await revelerUn(eqF, "J1 " + eqF + " (" + v.score[eqF] + " → " + (v.score[eqF] + 1) + "/" + objF + ")");
    } else {
      await revelerUn(eqS, "J1 " + eqS + " (" + v.score[eqS] + " → " + (v.score[eqS] + 1) + "/" + objS + ")");
    }
    if (!midFait && tours === 2) {
      midFait = true;
      // La tuile révélée : sa couleur est désormais PUBLIQUE (R5).
      const vMid = JOUEURS[0].dernierePartie();
      const tRev = vMid.plateau.find((t) => t.revelee);
      check(!!tRev, "au milieu de J1 : au moins 1 tuile est révélée");
      for (let i = 0; i < 4; i++) {
        const v = JOUEURS[i].dernierePartie();
        const tt = v.plateau.find((x) => x.id === tRev.id);
        check(tt.revelee === true && tt.couleur === tRev.couleur && tt.couleur !== null,
          "la couleur de la tuile révélée (« " + tt.mot + " ») est publique pour " + v.nom);
        const cachees = v.plateau.filter((x) => !x.revelee && x.couleur !== null).length;
        const doit = v.role === "espion"; // D-028 : les 2 espions voient les couleurs, tout le temps
        check(cachees === 0 || doit,
          "les couleurs NON révélées restent secrètes (" + v.nom + ")");
      }
    }
  }
  const vuesF1 = JOUEURS.map((j) => j.dernierePartie());
  const vFin1 = vuesF1[0];
  check(vFin1.fin !== null && vFin1.etat === "FIN", "J1 finit (état FIN, fin ≠ null)");
  check(vFin1.fin.vainqueur === eqS && vFin1.fin.raison === "tousMotsReveles",
    "la 2e équipe (objectif 8) GAGNE : « tousMotsReveles »");
  check(vFin1.score[eqS] === objS && vFin1.score[eqF] === objF - 1,
    "score final : " + objS + " pour la gagnante, " + (objF - 1) + "/" + objF + " pour l'autre");
  for (let i = 0; i < 4; i++) {
    const v = vuesF1[i];
    const cachees = v.plateau.filter((t) => !t.revelee && t.couleur !== null).length;
    const cache = v.plateau.filter((t) => !t.revelee).length;
    const doit = v.role === "espion"; // D-028 : les 2 espions voient les couleurs, tout le temps
    check(v.fin !== null && cachees === (doit ? cache : 0),
      "fin : la vue de " + v.nom + " est cohérente (fin reçue, secret R5 respecté)");
  }
  const nRev1 = vFin1.plateau.filter((t) => t.revelee).length;
  check(nRev1 === vFin1.score.blue + vFin1.score.red,
    "tuiles révélées (" + nRev1 + ") = somme des scores (jamais de neutre/assassin)");
  const ackRej1 = await dave.rejouer();
  check(ackRej1.ok === true && ackRej1.message === "Retour au lobby !",
    "rejouer après J1 : « Retour au lobby ! »");
  await delai(200);
  const lb1 = alice.dernierLobby();
  check(!!lb1 && lb1.etat === "LOBBY" && lb1.joueurs.length === 4 && lb1.joueurs.every((j) => j.prete === false),
    "lobby de retour : 4 joueurs, plus personne n'est prêt");
  const bobLb = lb1 && lb1.joueurs.find((j) => j.nom === "Bob");
  check(!!bobLb && bobLb.equipe === "red" && bobLb.role === "espion",
    "les équipes et rôles sont CONSERVÉS (Bob reste red/espion)");

  // ------------------------------------------------------------------ J2
  console.log("\nJ2 — Garde-fous, tour N=2 (R4), neutre (R3), victoire R8");
  for (const j of JOUEURS) await j.setPrete(true);
  await delai(100);
  const ackGo2 = await alice.lancer();
  check(ackGo2.ok === true, "J2 relancée");
  const vues2 = await attendreVue((x) => x.fin === null && x.score.blue === 0 && x.score.red === 0);
  check(!!vues2, "J2 : les 4 vues fraîches sont reçues");
  const vJ2 = vues2[0];
  const eqA = vJ2.couleur9, eqB = eqA === "blue" ? "red" : "blue";
  const espionATour = JOUEURS[ESPION[eqA]];
  const agentATour = JOUEURS[AGENT[eqA]];
  const espionADV = JOUEURS[ESPION[eqB]];
  const agentADV = JOUEURS[AGENT[eqB]];

  console.log("  Garde-fous (aucun ne modifie l'état) :");
  const g1 = await agentATour.selectionner(1);
  check(g1.ok === false && g1.message === "Il faut d'abord l'indice de ton espion.",
    "agent au tour, PAS d'indice : « Il faut d'abord l'indice de ton espion. »");
  const g2 = await agentADV.selectionner(1);
  check(g2.ok === false && g2.message === "Ce n'est pas le tour de ton équipe.",
    "agent de l'autre équipe : « Ce n'est pas le tour de ton équipe. »");
  const g3 = await espionADV.donnerIndice("xyz", 1);
  check(g3.ok === false && g3.message === "Ce n'est pas le tour de ton équipe.",
    "espion de l'autre équipe : « Ce n'est pas le tour de ton équipe. »");
  const g4 = await agentATour.donnerIndice("xyz", 1);
  check(g4.ok === false && g4.message === "Seul un espion peut donner un indice (D-020).",
    "agent qui indice : « Seul un espion peut donner un indice (D-020). »");
  const motPlateau = vJ2.plateau[0].mot;
  const g5 = await espionATour.donnerIndice(motPlateau, 1);
  check(g5.ok === false && g5.message.indexOf("est l'un des mots du plateau") !== -1,
    "indice = un mot DU PLATEAU : refusé (D-012)");
  const g6 = await espionATour.donnerIndice("xyz99", 99);
  check(g6.ok === false && g6.message.indexOf("Le nombre doit etre un entier entre 1 et") !== -1,
    "indice N=99 : refusé, message bornes (D-012)");
  const g7 = await espionATour.donnerIndice("xyz0", 0);
  check(g7.ok === false && g7.message.indexOf("Le nombre doit etre un entier entre 1 et") !== -1,
    "indice N=0 : refusé, message bornes (D-012)");
  const vuesG0 = await attendreVue((x) => x.etat === "INDICE" && x.indiceActif === null);
  check(!!vuesG0 && vuesG0[0].plateau.every((t) => !t.revelee),
    "après les 7 refus : AUCUN effet (état INDICE, aucun indice, 0 révélé)");

  console.log("  Tour N=2 : 1 bonne « continuez », la 2e « N atteint » (R4) :");
  const h1 = await espionATour.donnerIndice("groupe2", 2);
  check(h1.ok === true, "l'espion au tour donne l'indice N=2");
  const vuesG = await attendreVue((x) => x.etat === "SELECTION");
  check(!!vuesG && vuesG[0].indiceActif && vuesG[2].indiceActif
    && vuesG[0].indiceActif.equipe === eqA && vuesG[0].indiceActif.nombre === 2,
    "indiceActif PUBLIC pour les 2 équipes ({equipe: " + eqA + ", nombre: 2})");
  const vEspG = vuesG[ESPION[eqA]];
  const c1 = vEspG.plateau.find((t) => !t.revelee && t.couleur === eqA);
  check(!!c1, "l'espion au tour voit une tuile " + eqA + " non révélée");
  const h2 = await agentATour.selectionner(c1.id);
  check(h2.ok === true && h2.message.indexOf("Bonne selection (1/2)") !== -1,
    "1re bonne : « Bonne selection (1/2) » — le tour CONTINUE");
  const vuesG1 = await attendreVue((x) => x.bonnesDuTour === 1 && x.etat === "SELECTION");
  check(!!vuesG1 && vuesG1[0].bonnesDuTour === 1 && vuesG1[2].bonnesDuTour === 1,
    "bonnesDuTour = 1, PUBLIC pour les 2 équipes");
  const c2 = vuesG1[ESPION[eqA]].plateau.find((t) => !t.revelee && t.couleur === eqA);
  const h3 = await agentATour.selectionner(c2.id);
  check(h3.ok === true && h3.message.indexOf("N atteint") !== -1,
    "2e bonne : « N atteint » → tour terminé");
  const vuesG2 = await attendreVue((x) => x.etat === "INDICE");
  check(!!vuesG2 && vuesG2[0].equipeATour === eqB && vuesG2[0].indiceActif === null && vuesG2[0].bonnesDuTour === 0,
    "reset du tour : INDICE, tour de " + eqB + ", indice null, bonnes 0");

  console.log("  Tour de " + eqB + " : la NEUTRE (R3) :");
  await neutralUn(eqB, "J2 " + eqB + " (neutre)");
  const vuesN = JOUEURS.map((j) => j.dernierePartie());
  const tNeu = vuesN[0].plateau.filter((t) => t.revelee && t.couleur === "neutral");
  check(tNeu.length === 1 && vuesN[0].equipeATour === eqA,
    "la neutre est révélée ET le tour est rendu à " + eqA + " (R3)");
  check(vuesN.every((v) => v.plateau.find((t) => t.id === tNeu[0].id).couleur === "neutral"),
    "la couleur « neutral » de la tuile révélée est publique pour les 4");

  console.log("  La 1re équipe complète ses mots ; la 2e ne touche que des neutres :");
  const objA = vJ2.objectif[eqA];
  let tours2 = 0;
  while (true) {
    const v = JOUEURS[0].dernierePartie();
    if (v.fin) break;
    tours2++;
    if (tours2 > 40) { ko++; console.log("  KO  J2 : boucle sans fin (état : " + v.etat + ")"); break; }
    if (v.equipeATour === eqA) await revelerUn(eqA, "J2 " + eqA + " (" + v.score[eqA] + " → " + (v.score[eqA] + 1) + "/" + objA + ")");
    else await neutralUn(eqB, "J2 " + eqB + " (neutre " + (tours2 - (objA - 2) - 1) + ")");
  }
  const vuesF2 = JOUEURS.map((j) => j.dernierePartie());
  check(vuesF2[0].fin !== null && vuesF2[0].fin.vainqueur === eqA && vuesF2[0].fin.raison === "tousMotsReveles",
    "la 1re équipe GAGNE (tous ses mots révélés)");
  check(vuesF2[0].score[eqB] === 0, "la 2e équipe est restée à 0 (que des neutres)");
  const nNeutres = vuesF2[0].plateau.filter((t) => t.revelee && t.couleur === "neutral").length;
  check(nNeutres === objA - 2, nNeutres + " neutres révélées (le tour " + eqB + " ne sert qu'à perdre le tour)");
  for (let i = 0; i < 4; i++) check(vuesF2[i].fin !== null, "fin reçue par " + vuesF2[i].nom);
  const k1 = await espionATour.donnerIndice("trop tard", 1);
  check(k1.ok === false && k1.message === "La partie est terminée.",
    "indice après la fin : « La partie est terminée. »");
  const k2 = await agentATour.selectionner(1);
  check(k2.ok === false && k2.message === "La partie est terminée.",
    "sélection après la fin : « La partie est terminée. »");
  for (let i = 0; i < 4; i++) {
    const v = vuesF2[i];
    const cachees = v.plateau.filter((t) => !t.revelee && t.couleur !== null).length;
    const cache = v.plateau.filter((t) => !t.revelee).length;
    const doit = v.role === "espion"; // D-028 : les 2 espions voient les couleurs, tout le temps
    check(cachees === (doit ? cache : 0),
      "fin J2 : le secret R5 est cohérent dans la vue de " + v.nom);
  }
  const ackRej2 = await espionADV.rejouer();
  check(ackRej2.ok === true && ackRej2.message === "Retour au lobby !",
    "rejouer après J2 (demandé par un non-hôte : accepté)");
  await delai(200);
  const lb2 = alice.dernierLobby();
  check(!!lb2 && lb2.etat === "LOBBY" && lb2.joueurs.length === 4 && lb2.joueurs.every((j) => j.prete === false),
    "lobby après J2 : 4 joueurs, prêts remis à false");

  // ------------------------------------------------------------------ J3
  console.log("\nJ3 — L'ASSASSIN (R6) : l'équipe qui sélectionne PERD");
  for (const j of JOUEURS) await j.setPrete(true);
  await delai(100);
  const ackGo3 = await alice.lancer();
  check(ackGo3.ok === true, "J3 relancée");
  const vues3 = await attendreVue((x) => x.fin === null && x.etat === "INDICE");
  check(!!vues3, "J3 : les 4 vues fraîches sont reçues");
  const vJ3 = vues3[0];
  const eqC = vJ3.couleur9, eqD = eqC === "blue" ? "red" : "blue";
  const espionC = JOUEURS[ESPION[eqC]];
  const agentC = JOUEURS[AGENT[eqC]];
  const assassins = espionC.dernierePartie().plateau.filter((t) => t.couleur === "assassin");
  check(assassins.length === 1, "l'espion au tour voit EXACTEMENT 1 assassin");
  for (let i = 0; i < 4; i++) {
    const vj = JOUEURS[i].dernierePartie();
    const nb = vj.plateau.filter((t) => t.couleur !== null).length;
    const attendu = vj.role === "espion" ? 25 : 0; // D-028 : l'autre espion voit aussi
    check(nb === attendu,
      "J3 début : " + vj.nom + " (" + vj.role + ") voit " + nb + "/25 couleurs");
  }
  const h3b = await espionC.donnerIndice("adieu", 1);
  check(h3b.ok === true, "l'espion au tour donne l'indice (N=1)");
  const idAs = assassins[0].id;
  const s3 = await agentC.selectionner(idAs);
  check(s3.ok === true && s3.message.indexOf("ASSASSIN") !== -1 && s3.message.indexOf("GAGNE") !== -1,
    "l'agent au tour sélectionne l'assassin → « … ASSASSIN ! … GAGNE » (R6)");
  const vuesF3 = await attendreVue((x) => x.fin !== null);
  check(!!vuesF3 && vuesF3[0].etat === "FIN" && vuesF3[0].fin.raison === "assassin",
    "état FIN, raison « assassin »");
  check(vuesF3[0].fin.vainqueur === eqD, "l'équipe qui a sélectionné PERD : vainqueur = l'autre équipe");
  check(vuesF3[0].score.blue === 0 && vuesF3[0].score.red === 0,
    "score 0-0 : la partie est morte au premier coup");
  for (let i = 0; i < 4; i++) check(vuesF3[i].fin !== null, "fin reçue par " + vuesF3[i].nom);
  const tAs = vuesF3[0].plateau.find((t) => t.id === idAs);
  check(tAs.revelee === true && tAs.couleur === "assassin" && vuesF3.every((v) => v.plateau.find((x) => x.id === idAs).couleur === "assassin"),
    "la tuile assassin révélée : sa couleur est publique pour les 4");
  const ackRej3 = await alice.rejouer();
  check(ackRej3.ok === true && ackRej3.message === "Retour au lobby !",
    "rejouer après J3 : « Retour au lobby ! »");
  await delai(200);
  const lb3 = alice.dernierLobby();
  check(!!lb3 && lb3.etat === "LOBBY" && lb3.joueurs.length === 4 && lb3.joueurs.every((j) => j.prete === false),
    "lobby final : 4 joueurs, prêts remis à false");
  check(!!lb3 && lb3.joueurs.find((j) => j.nom === "Alice").host === true,
    "Alice est toujours l'hôte");

  // ------------------------------------------------------------------ fin
  console.log("\n──────────────────────────────────────");
  console.log("  RESULTAT : " + ok + " réussite(s), " + ko + " échec(s)");
  console.log("──────────────────────────────────────");
  srv.kill();
  process.exit(ko === 0 ? 0 : 1);
})().catch((e) => { console.error("ERREUR NON PRÉVUE :", e); process.exit(2); });
