// ==============================================================================
//  Codenames LoL — test-serveur.js
// ----------------------------------------------------------------------------
//  Lance le VRAI serveur (serveur.js) sur le port 3999 et lui parle avec de
//  VRAIS clients Socket.io. Chaque "joueur" est un simple socket : ce test
//  vérifie les règles du MULTIJOUEUR (lobby, hôte, conditions de lancement,
//  limites de salle, déconnexions), pas le moteur (celui-ci a ses tests).
//
//  Scénarios :
//    S1  Création de salle (R1 : code 4 lettres sans I/O, créateur = hôte)
//    S2  Rejoindre (code en minuscules accepté, "déjà dans une salle" refusé)
//    S3  Lancer : SEUL l'hôte (R4) + les 5 conditions, une par une
//    S5  Début de partie : « partieDemarree » pour tous, R5 (seul l'espion
//        de l'équipe au tour voit les couleurs)
//    S4  8 joueurs max, le 9e est refusé
//    S6  Hôte parti = salle fermée (M2) / retrait simple (M3) / vide = supprimée
//    S7  Déconnexion EN PARTIE (R7) : « partieTerminee » pour tous, salle détruite
//    S8  Rejouer (D-022) : retour au lobby, prêts remis à zéro, équipes/rôles gardés
//    S9  Zone d'attente (D-026) : retour au neutre (equipe null), rôle conservé
//    S10 Identité dans le lobby : chaque joueur porte son id (prérequis badge « Toi », D-026)
//
//  Commande : node test-serveur.js   (ou npm test)
// ==============================================================================

const fs = require("fs");
const { spawn } = require("child_process");
const ioClient = require("socket.io-client");

const PORT = 3999;
const URL_SRV = "http://localhost:" + PORT;

let ok = 0, ko = 0;
function check(cond, label) {
  if (cond) { ok++; console.log("  OK  " + label); }
  else      { ko++; console.log("  KO  " + label); }
}
function delai(ms) { return new Promise((r) => setTimeout(r, ms)); }

// --- Clients factices : chaque "joueur" = 1 socket réel -----------------------
function clientSocket() {
  const s = ioClient(URL_SRV, { transports: ["websocket"] });
  const reg = {
    socket: s,
    lobby: [],          // événements "lobby" reçus
    partie: [],         // événements "partie" reçus
    partieDemarree: [],
    partieTerminee: [],
    retourLobby: [],
    salleFermee: [],
  };
  s.on("lobby", (d) => reg.lobby.push(d));
  s.on("partie", (d) => reg.partie.push(d));
  s.on("partieDemarree", (d) => reg.partieDemarree.push(d));
  s.on("partieTerminee", (d) => reg.partieTerminee.push(d));
  s.on("retourLobby", (d) => reg.retourLobby.push(d));
  s.on("salleFermee", (d) => reg.salleFermee.push(d));
  reg.creer = (nom) =>
    new Promise((r) => s.emit("creerSalle", { nom }, (a) => r(a)));
  reg.rejoindre = (code, nom) =>
    new Promise((r) => s.emit("rejoindreSalle", { code, nom }, (a) => r(a)));
  reg.choisirEquipe = (equipe) =>
    new Promise((r) => s.emit("choisirEquipe", { equipe }, (a) => r(a)));
  reg.choisirRole = (role) =>
    new Promise((r) => s.emit("choisirRole", { role }, (a) => r(a)));
  reg.setPrete = (prete) =>
    new Promise((r) => s.emit("setPrete", { prete }, (a) => r(a)));
  reg.lancer = () =>
    new Promise((r) => s.emit("lancer", {}, (a) => r(a)));
  reg.dernierLobby = () => (reg.lobby.length ? reg.lobby[reg.lobby.length - 1] : null);
  reg.dernierePartie = () => (reg.partie.length ? reg.partie[reg.partie.length - 1] : null);
  reg.donnerIndice = (mot, nombre) =>
    new Promise((r) => s.emit("donnerIndice", { mot, nombre }, (a) => r(a)));
  reg.selectionner = (idTuile) =>
    new Promise((r) => s.emit("selectionner", { idTuile }, (a) => r(a)));
  reg.rejouer = () =>
    new Promise((r) => s.emit("rejouer", {}, (a) => r(a)));
  return reg;
}

// Attend qu'au moins 1 vue « partie » avec pred(vue) === true arrive (timeout ms)
function attendrePartieOu(reg, pred, ms) {
  ms = ms || 3000;
  const debut = Date.now();
  return new Promise((resolve) => {
    (function boucle() {
      const dern = reg.dernierePartie();
      if (dern && pred(dern)) return resolve(dern);
      if (Date.now() - debut > ms) return resolve(null);
      setTimeout(boucle, 20);
    })();
  });
}

// Attend qu'au moins 1 lobby avec pred(lobby) === true arrive (timeout 3 s)
function attendreLobbyOu(reg, pred, ms) {
  ms = ms || 3000;
  const debut = Date.now();
  return new Promise((resolve) => {
    (function boucle() {
      const dern = reg.dernierLobby();
      if (dern && pred(dern)) return resolve(dern);
      if (Date.now() - debut > ms) return resolve(null);
      setTimeout(boucle, 20);
    })();
  });
}

const MOTS = fs
  .readFileSync(__dirname + "/mots.txt", "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

(async () => {
  console.log("Lancement du serveur de test (port " + PORT + ")...");
  const srv = spawn("node", ["serveur.js"], {
    cwd: __dirname,
    env: Object.assign({}, process.env, { PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logSrv = "";
  srv.stdout.on("data", (d) => (logSrv += d));
  srv.stderr.on("data", (d) => (logSrv += d));
  await delai(700);

  // ------------------------------------------------------------------ S1
  console.log("\nS1 — Création de salle");
  const alice = clientSocket();
  const ackCreate = await alice.creer("Alice");
  check(ackCreate.ok === true && /^[A-Z]{4}$/.test(ackCreate.code),
    "création OK : code 4 lettres majuscules (« " + ackCreate.code + " »)");
  check(ackCreate.code.indexOf("I") === -1 && ackCreate.code.indexOf("O") === -1,
    "le code ne contient ni I ni O");
  const lobby1 = await attendreLobbyOu(alice, (l) => l.joueurs.length === 1);
  check(!!lobby1 && lobby1.code === ackCreate.code, "« lobby » reçu avec le même code");
  const moi = lobby1 && lobby1.joueurs.find((j) => j.nom === "Alice");
  check(!!moi && moi.host === true && moi.equipe === null && moi.role === "agent" && moi.prete === false,
    "créateur = hôte, sans équipe, rôle par défaut « agent », pas prêt");
  check(lobby1.peutLancer.ok === false &&
    lobby1.peutLancer.motif === "Il faut entre 4 et 8 joueurs (actuellement 1).",
    "peutLancer refuse avec le bon motif (1 joueur)");

  // ------------------------------------------------------------------ S2
  console.log("\nS2 — Rejoindre");
  const ackDup = await alice.creer("Alice");
  check(ackDup.ok === false && ackDup.message === "Tu es déjà dans une salle.",
    "deuxième « creerSalle » refusée : déjà dans une salle");
  const bob = clientSocket();
  const ackRej = await bob.rejoindre("ZZZZ", "Bob");
  check(ackRej.ok === false && ackRej.message === "Aucune salle avec le code ZZZZ.",
    "code inconnu refusé avec le bon message");
  const ackBob = await bob.rejoindre(ackCreate.code.toLowerCase(), "Bob");
  check(ackBob.ok === true && ackBob.code === ackCreate.code,
    "code tapé en MINUSCULES accepté (le serveur le met en majuscules)");
  const lobbyB = await attendreLobbyOu(bob, (l) => l.joueurs.length === 2);
  check(!!lobbyB && lobbyB.joueurs.map((j) => j.nom).join(",") === "Alice,Bob",
    "les 2 joueurs sont bien listés (Alice, Bob)");

  // ------------------------------------------------------------------ S3
  console.log("\nS3 — Lancer : hôte + 5 conditions");
  const ackLance = await bob.lancer();
  check(ackLance.ok === false && ackLance.message === "Seul l'hôte peut lancer la partie.",
    "un joueur non hôte est refusé");
  const ackC1 = await alice.lancer();
  check(ackC1.ok === false && ackC1.message === "Il faut entre 4 et 8 joueurs (actuellement 2).",
    "condition 1 : 2 joueurs, motif précis");
  const carol = clientSocket();
  await carol.rejoindre(ackCreate.code, "Carol");
  await delai(80);
  const dave = clientSocket();
  await dave.rejoindre(ackCreate.code, "Dave");
  await delai(80);
  // 4 AGENTS d'abord → le lancement manquera toujours d'ESPIONS.
  // Blue : Alice espion + Dave agent. Red : Bob agent + Carol espion.
  await alice.choisirEquipe("blue");
  await bob.choisirEquipe("red");
  await carol.choisirEquipe("red");
  await dave.choisirEquipe("blue");
  await delai(80);
  const ackC2 = await alice.lancer();
  check(ackC2.ok === false && ackC2.message === "Tous les joueurs doivent être prêts.",
    "condition 2 : pas tous prêts");
  for (const r of [alice, bob, carol, dave]) await r.setPrete(true);
  await delai(80);
  const ackC4 = await alice.lancer();
  check(ackC4.ok === false && ackC4.message === "Chaque équipe doit avoir au moins 1 espion.",
    "condition 4 : aucune équipe n'a d'espion (les 4 sont agents)");
  // Alice → espion : Blue OK (1 espion + 1 agent), Red toujours 0 espion.
  await alice.choisirRole("espion");
  await delai(80);
  const ackC4b = await alice.lancer();
  check(ackC4b.ok === false && ackC4b.message === "Chaque équipe doit avoir au moins 1 espion.",
    "condition 4 : le Red Side, lui, n'a pas d'espion");
  // Bob ET Carol → espions : Blue OK, Red = 2 espions / 0 agent.
  await carol.choisirRole("espion");
  await bob.choisirRole("espion");
  await delai(80);
  const ackC5 = await alice.lancer();
  check(ackC5.ok === false && ackC5.message === "Chaque équipe doit avoir au moins 1 agent.",
    "condition 5 : le Red Side n'a plus d'agent (les 2 Red sont espions)");
  // Bob → agent (réversible, D-018) : Red = 1 espion + 1 agent. Tout est OK.
  await bob.choisirRole("agent");
  await delai(80);
  const ackGO = await alice.lancer();
  check(ackGO.ok === true && ackGO.message === "Partie démarrée !",
    "les 5 conditions remplies : la partie démarre");

  // ------------------------------------------------------------------ S5
  console.log("\nS5 — Début de partie (R5 : le secret des couleurs)");
  await delai(200); // l'ack du lancer arrive avant les events degages
  for (const r of [alice, bob, carol, dave]) {
    const dp = r.dernierePartie();
    check(r.partieDemarree.length === 1 && !!dp && dp.code === ackCreate.code,
      "« partieDemarree » reçu par " + r.dernierLobby().joueurs.map((j) => j.nom).filter((n) => n === (dp && dp.nom)).join(""));
  }
  check(alice.dernierLobby().etat === "PARTIE", "le lobby passe en état PARTIE");
  const vA = alice.dernierePartie();
  check(vA.nom === "Alice" && vA.equipe === "blue" && vA.role === "espion"
    && vA.etat === "INDICE" && vA.indiceActif === null && vA.fin === null,
    "vue d'Alice : blue/espion, état INDICE, pas encore d'indice, pas de fin");
  check(vA.couleur9 === vA.equipeATour, "l'équipe à 9 mots commence (couleur9 = équipe au tour)");
  const autreEq = vA.equipeATour === "blue" ? "red" : "blue";
  check(vA.objectif[vA.couleur9] === 9 && vA.objectif[autreEq] === 8,
    "objectifs : 9 pour la première équipe, 8 pour l'autre");
  check(Array.isArray(vA.plateau) && vA.plateau.length === 25, "le plateau a 25 tuiles");
  check(vA.plateau.every((t) => MOTS.indexOf(t.mot) !== -1),
    "les 25 mots du plateau viennent bien de mots.txt");
  check(vA.plateau.every((t) => t.revelee === false), "aucune tuile révélée au début");
  // D-028 (28/11, Marina) : les DEUX espions voient les couleurs, tout le temps.
  // couleur9 est tiré au pile/face à chaque partie → on suit vA.couleur9,
  // jamais d'équipe en dur (sinon 50 % des lancements échoueraient —
  // bug du 26/11, détecté par Marina sur son PC).
  const vEsp = (vA.couleur9 === "blue" ? alice : carol).dernierePartie();
  const vAg = (vA.couleur9 === "blue" ? dave : bob).dernierePartie();
  const vEspHors = (vA.couleur9 === "blue" ? carol : alice).dernierePartie();
  check(vEsp.voitCouleurs === true && vEsp.estEspionATour === true && vEsp.estAgentATour === false,
    "l'espion de l'équipe au tour (" + vEsp.nom + ") : voitCouleurs = oui, estEspionATour = oui");
  check(vAg.voitCouleurs === false && vAg.estEspionATour === false && vAg.estAgentATour === true,
    "l'agent de l'équipe au tour (" + vAg.nom + ") : voitCouleurs = non, estEspionATour = non, estAgentATour = oui");
  check(vEsp.plateau.filter((t) => t.couleur !== null).length === 25,
    "l'espion au tour (" + vEsp.nom + ") voit les 25 couleurs");
  check(vAg.plateau.filter((t) => t.couleur !== null).length === 0,
    "l'agent au tour (" + vAg.nom + ") n'en voit AUCUNE : le secret est intact (R5)");
  check(vEspHors.voitCouleurs === true && vEspHors.estEspionATour === false &&
    vEspHors.plateau.filter((t) => t.couleur !== null).length === 25,
    "l'autre espion (" + vEspHors.nom + ") : voitCouleurs = OUI (D-028) mais estEspionATour = NON (pas son tour)");
  check(vA.historique instanceof Array && vA.historique.length === 0,
    "la vue porte le journal « historique », vide au début de partie");


  // ------------------------------------------------------------------ S4
  console.log("\nS4 — 8 joueurs max, 9e refusé");
  const eve = clientSocket();
  const ackEve = await eve.creer("Eve");
  await delai(80);
  const extra = ["Bob2", "Cara", "Dan", "Ella", "Finn", "Gina", "Hana"]; // 7 + Eve = 8
  for (const nom of extra) {
    const r = clientSocket();
    await r.rejoindre(ackEve.code, nom);
    await delai(50);
  }
  const lobby8 = await attendreLobbyOu(eve, (l) => l.joueurs.length === 8);
  check(!!lobby8 && lobby8.joueurs.length === 8, "8 joueurs : la salle est pleine");
  const ninth = clientSocket();
  const ack9 = await ninth.rejoindre(ackEve.code, "Hugo");
  check(ack9.ok === false && ack9.message === "Salle complète : 8 joueurs maximum.",
    "le 9e joueur est REFUSÉ avec le bon message");
  check(ack9.ok === false && eve.dernierLobby().joueurs.length === 8,
    "et la salle reste à 8 joueurs");

  // ------------------------------------------------------------------ S6
  console.log("\nS6 — Déconnexions dans le lobby");
  const hilda = clientSocket();
  const ackH = await hilda.creer("Hilda");
  await delai(80);
  const karl = clientSocket();
  await karl.rejoindre(ackH.code, "Karl");
  await delai(80);
  hilda.socket.disconnect(); // l'HÔTE part
  await delai(250);
  check(karl.salleFermee.length === 1
    && karl.salleFermee[0].motif === "L'hôte a quitté la salle : la partie est fermée.",
    "hôte parti : « salleFermee » avec le bon motif");
  const retard = clientSocket();
  const ackRetard = await retard.rejoindre(ackH.code, "Retardataire");
  check(ackRetard.ok === false && ackRetard.message === "Aucune salle avec le code " + ackH.code + ".",
    "la salle fermée est bien SUPPRIMÉE (le code ne marche plus)");

  const papa = clientSocket();
  const ackPapa = await papa.creer("Papa");
  await delai(80);
  const petit = clientSocket();
  await petit.rejoindre(ackPapa.code, "Petit");
  await delai(80);
  petit.socket.disconnect(); // un simple JOUEUR part
  await delai(250);
  const lobbyApres = await attendreLobbyOu(papa, (l) => l.joueurs.length === 1);
  check(papa.salleFermee.length === 0 && !!lobbyApres && lobbyApres.joueurs.length === 1,
    "retrait simple : la salle continue (M3), aucun « salleFermee »");
  papa.socket.disconnect(); // plus personne
  await delai(250);
  const p3 = clientSocket();
  const ackP3 = await p3.rejoindre(ackPapa.code, "P3");
  check(ackP3.ok === false && ackP3.message === "Aucune salle avec le code " + ackPapa.code + ".",
    "salle vide : supprimée automatiquement");

  // ------------------------------------------------------------------ S7
  console.log("\nS7 — Déconnexion EN PARTIE (R7)");
  const zoe = clientSocket();
  const ackZ = await zoe.creer("Zoe");
  await delai(80);
  const yves = clientSocket();
  await yves.rejoindre(ackZ.code, "Yves");
  const urs = clientSocket();
  await urs.rejoindre(ackZ.code, "Urs");
  const thib = clientSocket();
  await thib.rejoindre(ackZ.code, "Thib");
  await delai(120);
  await zoe.choisirEquipe("blue"); await zoe.choisirRole("espion");
  await yves.choisirEquipe("red");  await yves.choisirRole("espion");
  await urs.choisirEquipe("blue");  await urs.choisirRole("agent");
  await thib.choisirEquipe("red");  await thib.choisirRole("agent");
  for (const r of [zoe, yves, urs, thib]) await r.setPrete(true);
  await delai(120);
  const ackZgo = await zoe.lancer();
  check(ackZgo.ok === true && ackZgo.message === "Partie démarrée !",
    "la partie démarre (4 joueurs, 2 espions, 2 agents)");
  await delai(200);
  check(zoe.dernierePartie() && zoe.dernierePartie().etat === "INDICE",
    "les 4 sont bien en pleine partie (état INDICE)");
  thib.socket.disconnect(); // Thib coupe pendant la partie
  await delai(400);
  for (const r of [zoe, yves, urs]) {
    check(r.partieTerminee.length === 1
      && r.partieTerminee[0].motif === "Un joueur s'est déconnecté : la partie est annulée."
      && r.partieTerminee[0].code === ackZ.code,
      "« partieTerminee » pour " + r.dernierePartie().nom + " (motif exact + code)");
  }
  const late = clientSocket();
  const ackLate = await late.rejoindre(ackZ.code, "Late");
  check(ackLate.ok === false && ackLate.message === "Aucune salle avec le code " + ackZ.code + ".",
    "la salle est DÉTRUITE : le code ne marche plus après la déconnexion");

  // ------------------------------------------------------------------ S8
  console.log("\nS8 — Rejouer (D-022) : retour au lobby");
  const a2 = clientSocket();
  const ackA2 = await a2.creer("A2");
  await delai(80);
  const b2 = clientSocket();
  await b2.rejoindre(ackA2.code, "B2");
  const c2 = clientSocket();
  await c2.rejoindre(ackA2.code, "C2");
  const d2 = clientSocket();
  await d2.rejoindre(ackA2.code, "D2");
  await delai(120);
  // A2 espion blue, D2 agent blue / B2 espion red, C2 agent red.
  await a2.choisirEquipe("blue"); await a2.choisirRole("espion");
  await d2.choisirEquipe("blue"); await d2.choisirRole("agent");
  await b2.choisirEquipe("red");  await b2.choisirRole("espion");
  await c2.choisirEquipe("red");  await c2.choisirRole("agent");
  for (const r of [a2, b2, c2, d2]) await r.setPrete(true);
  await delai(120);
  const ackA2go = await a2.lancer();
  check(ackA2go.ok === true, "partie #2 lancée");
  await delai(200);
  // Refus de rejouer alors que la partie est EN COURS.
  const ackRej1 = await a2.rejouer();
  check(ackRej1.ok === false && ackRej1.message === "La partie n'est pas terminée.",
    "« rejouer » refusé pendant la partie (motif exact)");
  // Faire perdre l'équipe au tour : son espion lit la couleur assassin,
  // un agent de l'équipe au tour la sélectionne → l'équipe adverse gagne.
  const eqTour = a2.dernierePartie().equipeATour;
  const espionATour = { blue: a2, red: b2 }[eqTour];
  const agentATour  = { blue: d2, red: c2 }[eqTour];
  const ackHint = await espionATour.donnerIndice("xyzzy42", 1);
  check(ackHint.ok === true, "l'espion au tour donne l'indice (état → SELECTION)");
  const idAssassin = espionATour.dernierePartie().plateau.find((t) => t.couleur === "assassin").id;
  const ackSel = await agentATour.selectionner(idAssassin);
  check(ackSel.ok === true && ackSel.message.indexOf("ASSASSIN") !== -1,
    "l'agent de l'équipe au tour sélectionne l'assassin → message ASSASSIN");
  const vFin = await attendrePartieOu(a2, (v) => v.fin !== null);
  check(!!vFin && vFin.etat === "FIN" && vFin.fin.raison === "assassin"
    && vFin.fin.vainqueur !== eqTour,
    "vue de fin : état FIN, raison « assassin », vainqueur = l'autre équipe");
  check(vFin.score[eqTour] + vFin.score[eqTour === "blue" ? "red" : "blue"] === 0,
    "score : aucune équipe n'a révélé de mot (partie morte au 1er coup)");
  // Après la fin : plus d'indice ni de sélection possibles.
  const a3ind = await a2.donnerIndice("khamaj", 1);
  check(a3ind.ok === false && a3ind.message === "La partie est terminée.",
    "donnerIndice après la fin : « La partie est terminée. »");
  const a3sel = await d2.selectionner(1);
  check(a3sel.ok === false && a3sel.message === "La partie est terminée.",
    "selectionner après la fin : « La partie est terminée. »");
  const ackRej2 = await d2.rejouer(); // n'importe qui peut demander
  check(ackRej2.ok === true && ackRej2.message === "Retour au lobby !",
    "« rejouer » accepté après la fin : « Retour au lobby ! »");
  await delai(250);
  for (const r of [a2, b2, c2, d2]) {
    check(r.retourLobby.length === 1 && r.retourLobby[0].code === ackA2.code,
      "« retourLobby » reçu par " + r.dernierLobby().joueurs.length + " joueurs (code " + ackA2.code + ")");
  }
  const lb2 = await attendreLobbyOu(a2, (l) => l.etat === "LOBBY");
  check(!!lb2 && lb2.joueurs.length === 4 && lb2.joueurs.every((j) => j.prete === false),
    "lobby de retour : 4 joueurs, PLUS personne n'est prêt (M4)");
  const moiB2 = lb2 && lb2.joueurs.find((j) => j.nom === "B2");
  check(!!moiB2 && moiB2.equipe === "red" && moiB2.role === "espion" && moiB2.host === false,
    "les équipes et rôles sont CONSERVÉS (B2 reste red/espion)");
  const a2b = lb2 && lb2.joueurs.find((j) => j.nom === "A2");
  check(!!a2b && a2b.host === true, "l'hôte est toujours A2");
  check(!!lb2 && lb2.peutLancer.ok === false
    && lb2.peutLancer.motif === "Tous les joueurs doivent être prêts.",
    "peutLancer : 4 joueurs OK, mais plus personne n'est prêt");
  // Les parties en cours sont bien interdites avant retour : déjà testé ci-dessus.

  // ------------------------------------------------------------------ S9
  console.log("\nS9 — Zone d'attente (neutre) : aller-retour, D-026");
  const a9 = clientSocket(), b9 = clientSocket(), c9 = clientSocket();
  const ackA9 = await a9.creer("A9");
  await b9.rejoindre(ackA9.code, "B9");
  await c9.rejoindre(ackA9.code, "C9");
  await delai(250);
  let lb9 = await attendreLobbyOu(a9, (l) => l.joueurs.length === 3);
  const b9x = lb9 && lb9.joueurs.find((j) => j.nom === "B9");
  check(!!b9x && b9x.equipe === null, "à l'arrivée : B9 est dans la zone d'attente (equipe null)");
  const a9eq = await b9.choisirEquipe("blue");
  check(a9eq.ok === true, "choisirEquipe(\"blue\") : accepté");
  lb9 = await attendreLobbyOu(a9, (l) => { const j = l.joueurs.find((x) => x.nom === "B9"); return j && j.equipe === "blue"; });
  check(!!lb9, "lobby : B9 est placé dans le carré Blue Side");
  const a9ro = await b9.choisirRole("espion");
  check(a9ro.ok === true, "choisirRole(\"espion\") : accepté");
  const a9ne = await b9.choisirEquipe("neutre");
  check(a9ne.ok === true, "choisirEquipe(\"neutre\") : accepté");
  lb9 = await attendreLobbyOu(a9, (l) => { const j = l.joueurs.find((x) => x.nom === "B9"); return j && j.equipe === null; });
  check(!!lb9, "lobby : B9 est REPARTI dans la zone d'attente (equipe null)");
  const b9y = lb9 && lb9.joueurs.find((j) => j.nom === "B9");
  check(!!b9y && b9y.role === "espion", "retour au neutre : le rôle est CONSERVÉ (espion)");
  const a9mauv = await a9.choisirEquipe("vert");
  check(a9mauv.ok === false && a9mauv.message === "Équipe inconnue (blue, red ou neutre).",
    "choisirEquipe(\"vert\") : refusé, « Équipe inconnue (blue, red ou neutre). »");
  const a9z = a9.dernierLobby() && a9.dernierLobby().joueurs.find((j) => j.nom === "A9");
  check(!!a9z && a9z.equipe === null, "A9 n'a pas bougé (toujours en attente)");
  for (const r of [a9, b9, c9]) r.socket.disconnect();

  // ------------------------------------------------------------------ S10
  console.log("\nS10 — Identité dans le lobby : chaque joueur porte son id (D-026)");
  const a10 = clientSocket(), b10 = clientSocket();
  const ackA10 = await a10.creer("A10");
  await b10.rejoindre(ackA10.code, "B10");
  await delai(250);
  let lb10 = await attendreLobbyOu(a10, (l) => l.joueurs.length === 2);
  check(!!lb10 && lb10.joueurs.every((j) => typeof j.id === "string" && j.id.length > 0),
    "chaque joueur du lobby porte un id (chaîne non vide)");
  const ids10 = lb10 && lb10.joueurs.map((j) => j.id);
  check(!!ids10 && new Set(ids10).size === 2, "les ids sont UNIQUEs (2 joueurs, 2 ids différents)");
  const moi10 = lb10 && lb10.joueurs.find((j) => j.id === a10.socket.id);
  check(!!moi10 && moi10.nom === "A10", "mon id dans le lobby = mon socket.id (je peux me reconnaître)");
  const b10x = lb10 && lb10.joueurs.find((j) => j.id === b10.socket.id);
  check(!!b10x && b10x.nom === "B10", "l'id de B10 = le socket.id de B10 (zone d'attente comprise)");
  await b10.choisirEquipe("blue");
  lb10 = await attendreLobbyOu(a10, (l) => { const j = l.joueurs.find((x) => x.nom === "B10"); return j && j.equipe === "blue"; });
  const b10y = lb10 && lb10.joueurs.find((j) => j.nom === "B10");
  check(!!b10y && b10y.id === b10.socket.id, "l'identité est STABLE : même id après avoir changé d'équipe");
  for (const r of [a10, b10]) r.socket.disconnect();

  // ------------------------------------------------------------------ fin
  console.log("\n──────────────────────────────────────");
  console.log("  RESULTAT : " + ok + " réussite(s), " + ko + " échec(s)");
  console.log("──────────────────────────────────────");
  srv.kill();
  process.exit(ko === 0 ? 0 : 1);
})().catch((e) => { console.error("ERREUR NON PRÉVUE :", e); process.exit(2); });
