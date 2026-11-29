// ============================================================================
//  Codenames LoL \u2014 Le\u00e7on 3 \u2014 test \u00ab faux-navigateur \u00bb du PLATEAU de partie
// ----------------------------------------------------------------------------
//  Fait tourner public/client.js DANS Node (pas de vrai navigateur) avec un
//  DOM factice, et v\u00e9rifie la LOGIQUE de l\u2019\u00e9cran de partie.
//  UI-1 : la page ne d\u00e9cide de RIEN \u2014 elle peint l\u2019\u00e9tat envoy\u00e9 par le
//  serveur et envoie des INTENTIONS. Un refus du serveur = message tel quel (D-016).
//
//  Ce que ce test v\u00e9rifie :
//    J-1  la vue \u00ab partie \u00bb est peinte : score, bandeau de tour, 25 tuiles, journal ;
//    J-2  AGENT : il ne voit AUCUNE couleur (secret R5), pas de formulaire d\u2019indice ;
//    J-3  cliquer une tuile en INDICE \u2192 intention \u00ab selectionner \u00bb + refus tel quel ;
//    J-4  ESPION au tour : voit les 25 couleurs (D-028), formulaire d\u2019indice ;
//    J-5  apr\u00e8s l\u2019indice : bandeau, formulaire masqu\u00e9, tuile r\u00e9v\u00e9l\u00e9e peinte
//         en couleur pour TOUS, clic = \u00ab selectionner \u00bb ;
//    J-6  double indice : intention transmise, refus du serveur tel quel ;
//    J-7  l\u2019ESPION qui clique : intention transmise, refus du serveur tel quel (D-020) ;
//    J-8  FIN : vainqueur + raison + score peints, \u00ab Rejouer \u00bb actif, tuiles inactives ;
//    J-9  \u00ab Rejouer \u00bb \u2192 intention \u00ab rejouer \u00bb \u2192 \u00ab retourLobby \u00bb \u2192 \u00e9cran lobby (D-022).
//
//  Commande : node test-plateau-faux-navigateur.js   (ou npm test)
// ============================================================================

let ok = 0, ko = 0;
function check(cond, label) {
  if (cond) { ok++; console.log("  OK  " + label); }
  else      { ko++; console.log("  KO  " + label); }
}


// --- C-1  Cohérence des ids : chaque id demandé par client.js doit EXISTER
// dans index.html (le faux navigateur crée tout à la demande : il ne peut PAS
// détecter un id manquant — c'est la vraie leçon du 12/12, bouton « Rejouer »).
const _fs = require("fs");
const _client = _fs.readFileSync(__dirname + "/public/client.js", "utf8");
const _html = _fs.readFileSync(__dirname + "/public/index.html", "utf8");
const _ids = new Set([..._html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const _refs = [...new Set([..._client.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]))];
const _manquants = _refs.filter((r) => !_ids.has(r));
check(_manquants.length === 0,
  "C-1 tous les ids de client.js existent dans index.html" +
  (_manquants.length ? " — MANQUANTS : " + _manquants.join(", ") : ""));

// --- DOM factice minimal -------------------------------------------------------
// Les \u00e9l\u00e9ments sont cr\u00e9\u00e9s \u00e0 la demande. \u00ab appendChild \u00bb archive
// l\u2019enfant sous SA cl\u00e9 (tuile-1, tuile-25 \u2026) pour que le test l\u2019inspecte.
const elements = {};
function fabriqueEl(id) {
  const el = {
    id: id || "",
    textContent: "",
    value: "",
    disabled: false,
    style: {},
    dataset: {},
    listeners: {},
    _children: [],
  };
  el.classList = {
    _set: new Set(),
    add: (n) => el.classList._set.add(n),
    remove: (n) => el.classList._set.delete(n),
    contains: (n) => el.classList._set.has(n),
    toggle: (n, force) => (force === undefined
      ? (el.classList._set.has(n) ? el.classList._set.delete(n) : el.classList._set.add(n))
      : (force ? el.classList._set.add(n) : el.classList._set.delete(n))),
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  el.appendChild = (enfant) => {
    el._children.push(enfant);
    if (enfant.id) elements[enfant.id] = enfant;
    return enfant;
  };
  let _html = "";
  Object.defineProperty(el, "innerHTML", {
    get: () => _html,
    set: (v) => { _html = v; if (v === "") el._children.length = 0; },
  });
  return el;
}
function element(id) {
  if (!elements[id]) elements[id] = fabriqueEl(id);
  return elements[id];
}

global.document = {
  getElementById: element,
  querySelectorAll: () => [],
  createElement: () => fabriqueEl(""),
};
Object.defineProperty(global, "navigator", {
  value: { clipboard: { writeText: () => Promise.resolve() } }, configurable: true,
});

// --- Socket.io factice : capture les INTENTIONS de la page ---------------------
const emissions = [];
let leSocket = null;
global.io = () => {
  leSocket = {
    id: "MOI-123",
    listeners: {},
    on(evt, fn) { this.listeners[evt] = fn; },
    emit(evt, d, cb) { emissions.push({ evt, d, cb }); return this; },
  };
  return leSocket;
};

require("./public/client.js"); // la page est \u00ab charg\u00e9e \u00bb

// --- Vues \u00ab partie \u00bb : ce que le serveur ENVOIERAIT \u00e0 un joueur --------
// (le secret est d\u00e9j\u00e0 d\u00e9coup\u00e9 par le serveur \u2014 la page n\u2019a pas \u00e0 le re-faire.)

const COULEURS = ["blue","blue","blue","blue","blue","blue","blue","blue","blue",
  "red","red","red","red","red","red","red","red",
  "jaune","noir","assassin",
  "neutre","neutre","neutre","neutre","neutre"];
const MOTS = ["Dragon","Garen","Lux","Ahri","Yasuo","Jinx","Vi","Ekko","Kaisa",
  "Draven","Zed","Riven","Malzahar","Quinn","Tristana","Karma","Sivir",
  "Nami","Tahm","Mundo","Blitz","Fiddle","Graves","Soraka","Veloz"];

// AGENT : aucune couleur (couleur = null partout).
const vueAgentBase = {
  code: "ABCD", nom: "Marina", equipe: "blue", role: "agent",
  etat: "INDICE", equipeATour: "blue", couleur9: "blue",
  objectif: { blue: 9, red: 8 },
  score: { blue: 0, red: 0 },
  indiceActif: null, bonnesDuTour: 0, historique: [],
  plateau: MOTS.map((mot, i) => ({ id: i + 1, mot, revelee: false, couleur: null })),
  fin: null,
  resume: ["Blue Side 0/9 \u2014 Red Side 0/8 \u00b7 au tour de : Blue Side."],
  estEspionATour: false, voitCouleurs: false, estAgentATour: true,
  actifs: ["Espion"],
};
// ESPION au tour : voit les 25 couleurs (D-028).
const vueEspionBase = Object.assign({}, vueAgentBase, {
  nom: "Espion", role: "espion",
  plateau: MOTS.map((mot, i) => ({ id: i + 1, mot, revelee: false, couleur: COULEURS[i] })),
  estEspionATour: true, voitCouleurs: true, estAgentATour: false,
  actifs: ["Espion"],
});
function vueAgent(extra) {
  const v = JSON.parse(JSON.stringify(vueAgentBase));
  Object.assign(v, extra || {});
  return v;
}
function vueEspion(extra) {
  const v = JSON.parse(JSON.stringify(vueEspionBase));
  Object.assign(v, extra || {});
  return v;
}
const nbTuiles = () => Object.keys(elements).filter((k) => /^tuile-\d+$/.test(k)).length;

(async () => {
  console.log("\u2500\u2500 Faux-navigateur : PLATEAU de partie (Le\u00e7on 3) \u2500\u2500");

  check(typeof leSocket.listeners["partie"] === "function", "la page \u00e9coute \u00ab partie \u00bb");
  check(typeof leSocket.listeners["retourLobby"] === "function", "la page \u00e9coute \u00ab retourLobby \u00bb");
  check(typeof leSocket.listeners["partieTerminee"] === "function", "la page \u00e9coute \u00ab partieTerminee \u00bb");

  // \u2500\u2500 J-1 : la vue est peinte \u2500\u2500
  leSocket.listeners["partie"](vueAgent());
  check(element("ecran-partie").classList.contains("visible"), "J-1 \u00ab partie \u00bb : \u00e9cran jeu visible");
  check(element("titre-jeu").textContent.indexOf("Blue Side 0/9") !== -1 &&
        element("titre-jeu").textContent.indexOf("Red Side 0/8") !== -1,
        "J-1 bandeau : \u00ab Blue Side 0/9 \u2014 Red Side 0/8 \u00bb");
  check(element("bande-tour").textContent === "Au tour de Espion, espion de l'\u00e9quipe Blue Side",
        "J-1 bandeau de tour (D-032) : le NOM de l'espion au tour + \u00e9quipe");
  check(element("badge-joueur").textContent === "Ton \u00e9quipe : Blue Side \u00b7 R\u00f4le : agent",
        "J-1 D-032 badge : \u00ab Ton \u00e9quipe : Blue Side \u00b7 R\u00f4le : agent \u00bb");
  check(nbTuiles() === 25, "J-1 plateau : 25 tuiles");
  check(element("bande-indice").textContent.indexOf("En attente de l'indice") !== -1,
        "J-1 bandeau indice (INDICE, pas moi) : \u00ab En attente de l'indice \u2026 \u00bb");
  check(element("journal").textContent.indexOf("(rien pour l'instant)") !== -1,
        "J-1 journal vide : \u00ab (rien pour l'instant) \u00bb");
  check(element("btn-rejouer").disabled === true, "J-1 avant la fin : \u00ab Rejouer \u00bb INACTIF");

  // \u2500\u2500 J-2 : l'AGENT ne voit aucune couleur, pas de formulaire \u2500\u2500
  check(!elements["tuile-1"].dataset.couleur,
        "J-2 AGENT : tuile 1 n'affiche PAS sa couleur (secret R5)");
  check(!elements["tuile-18"].dataset.couleur,
        "J-2 AGENT : tuile 18 (jaune en vrai) n'affiche PAS sa couleur");
  check(element("formulaire-indice").style.display !== "block",
        "J-2 AGENT : le formulaire d'indice est ABSENT");

  // \u2500\u2500 J-3 : cliquer une tuile en INDICE \u2192 intention + refus tel quel \u2500\u2500
  const nEm1 = emissions.length;
  elements["tuile-1"].listeners["click"]();
  check(emissions.length === nEm1 + 1, "J-3 clic tuile en INDICE : UNE intention");
  check(emissions[nEm1].evt === "selectionner" && emissions[nEm1].d.idTuile === 1,
        "J-3 cette intention : \u00ab selectionner {idTuile:1} \u00bb");
  emissions[nEm1].cb({ ok: false, message: "Il faut d'abord l'indice de ton espion." });
  check(element("toast").textContent === "Il faut d'abord l'indice de ton espion.",
        "J-3 refus : message du serveur TEL QUEL (D-016)");

  // \u2500\u2500 J-4 : L'ESPION au tour : couleurs + formulaire \u2500\u2500
  leSocket.listeners["partie"](vueEspion());
  check(elements["tuile-1"].dataset.couleur === "blue", "J-4 ESPION : tuile 1 = \u00ab blue \u00bb (D-028)");
  check(elements["tuile-18"].dataset.couleur === "jaune", "J-4 ESPION : tuile 18 = \u00ab jaune \u00bb");
  check(elements["tuile-20"].dataset.couleur === "assassin", "J-4 ESPION : tuile 20 = \u00ab assassin \u00bb");
  check(element("bande-indice").textContent.indexOf("À toi de donner l'indice") !== -1,
        "J-4 bandeau indice (INDICE, moi espion au tour) : \u00ab À toi de donner l'indice \u2026 \u00bb");
  check(element("formulaire-indice").style.display === "block",
        "J-4 ESPION au tour : le formulaire d'indice est AFFICH\u00c9");

  const nEm2 = emissions.length;
  element("indice-mot").value = "";
  element("indice-nombre").value = "";
  element("btn-indice").listeners["click"]();
  check(emissions.length === nEm2, "J-4 formulaire vide : RIEN envoy\u00e9");

  element("indice-mot").value = "Dragon";
  element("indice-nombre").value = "2";
  element("btn-indice").listeners["click"]();
  check(emissions.length === nEm2 + 1, "J-4 formulaire complet : UNE intention");
  const emIndice = emissions[emissions.length - 1];
  check(emIndice.evt === "donnerIndice" && emIndice.d.mot === "Dragon" && emIndice.d.nombre === "2",
        "J-4 cette intention : \u00ab donnerIndice {mot:Dragon, nombre:2} \u00bb");

  // \u2500\u2500 J-5 : apr\u00e8s l'indice : SELECTION + tuile r\u00e9v\u00e9l\u00e9e pour TOUS \u2500\u2500
  const vueSel = vueAgent({
    etat: "SELECTION",
    indiceActif: { equipe: "blue", mot: "dragon", nombre: 2 },
    bonnesDuTour: 1,
    role: "espion",
    actifs: ["Marina"],
    score: { blue: 1, red: 0 },
    historique: [
      { type: "indice", equipe: "blue", mot: "dragon", nombre: 2 },
      { type: "selection", equipe: "blue", idTuile: 1 },
      { type: "revele", idTuile: 1, mot: "Dragon", couleur: "blue" },
    ],
  });
  vueSel.plateau[0] = { id: 1, mot: "Dragon", revelee: true, couleur: "blue" }; // r\u00e9v\u00e9l\u00e9e : couleur publique
  leSocket.listeners["partie"](vueSel);

  check(element("bande-indice").textContent.indexOf("dragon") !== -1, "J-5 bandeau (SELECTION) : l'indice \u00ab dragon \u00bb");
  check(element("bande-indice").textContent.indexOf("2") !== -1, "J-5 bandeau (SELECTION) : le nombre 2");
  check(element("bande-indice").textContent.indexOf("1 bonne") !== -1, "J-5 bandeau (SELECTION) : \u00ab 1 bonne \u00bb");
  check(element("formulaire-indice").style.display !== "block", "J-5 SELECTION : formulaire d'indice MASQU\u00c9");
  check(elements["tuile-1"].classList.contains("revelee"), "J-5 tuile 1 : classe \u00ab revelee \u00bb");
  check(elements["tuile-1"].dataset.couleur === "blue",
        "J-5 tuile 1 r\u00e9v\u00e9l\u00e9e : peinte en \u00ab blue \u00bb POUR TOUS (m\u00eame l'agent)");
  check(element("titre-jeu").textContent.indexOf("Blue Side 1/9") !== -1, "J-5 score mis \u00e0 jour \u00ab Blue Side 1/9 \u00bb");
  check(element("bande-tour").textContent === "Au tour de Marina, agent(s) de l'\u00e9quipe Blue Side",
        "J-5 D-032 bandeau : le NOM de l'agent au tour (SELECTION)");
  check(element("badge-joueur").textContent === "Ton \u00e9quipe : Blue Side \u00b7 R\u00f4le : Espion",
        "J-5 D-032 badge : le joueur est ESPION (r\u00f4le du joueur, pas du tour)");

  const nEm3 = emissions.length;
  elements["tuile-3"].listeners["click"]();
  check(emissions.length === nEm3 + 1 && emissions[nEm3].evt === "selectionner" && emissions[nEm3].d.idTuile === 3,
        "J-5 clic tuile 3 en SELECTION : \u00ab selectionner {idTuile:3} \u00bb");

  const nEm4 = emissions.length;
  elements["tuile-1"].listeners["click"]();
  check(emissions.length === nEm4, "J-5 clic sur une tuile r\u00e9v\u00e9l\u00e9e : RIEN envoy\u00e9 (inactive)");

  // \u2500\u2500 J-6 : double indice \u2192 refus tel quel \u2500\u2500
  leSocket.listeners["partie"](vueEspion({
    etat: "SELECTION",
    indiceActif: { equipe: "blue", mot: "dragon", nombre: 2 },
    bonnesDuTour: 0,
  }));
  check(element("formulaire-indice").style.display !== "block", "J-6 SELECTION : formulaire MASQU\u00c9 (indice d\u00e9j\u00e0 donn\u00e9)");
  element("indice-mot").value = "Solaire";
  element("indice-nombre").value = "3";
  const nEm5 = emissions.length;
  element("btn-indice").listeners["click"]();
  check(emissions.length === nEm5 + 1, "J-6 clic \u00ab Donner l'indice \u00bb en SELECTION : intention transmise");
  emissions[nEm5].cb({ ok: false, message: "L'indice est d\u00e9j\u00e0 donn\u00e9 : c'est le moment de s\u00e9lectionner." });
  check(element("toast").textContent === "L'indice est d\u00e9j\u00e0 donn\u00e9 : c'est le moment de s\u00e9lectionner.",
        "J-6 double indice : message du serveur TEL QUEL (D-016)");

  // \u2500\u2500 J-7 : l'ESPION ne s\u00e9lectionne jamais \u2500\u2500
  const nEm6 = emissions.length;
  elements["tuile-5"].listeners["click"]();
  check(emissions.length === nEm6 + 1 && emissions[nEm6].evt === "selectionner",
        "J-7 ESPION clique une tuile : intention transmise (le serveur est le juge)");
  emissions[nEm6].cb({ ok: false, message: "Un espion ne s\u00e9lectionne jamais (D-020)." });
  check(element("toast").textContent === "Un espion ne s\u00e9lectionne jamais (D-020).",
        "J-7 ESPION : refus du serveur TEL QUEL (D-020)");

  // \u2500\u2500 J-8 : la FIN est peinte \u2500\u2500
  const vueFin = vueAgent({
    etat: "FIN",
    score: { blue: 9, red: 3 },
    fin: { vainqueur: "blue", raison: "tous ses mots reveles" },
  });
  leSocket.listeners["partie"](vueFin);
  check(element("fin-jeu").style.display === "block", "J-8 FIN : bloc \u00ab fin de partie \u00bb visible");
  check(element("fin-vainqueur").textContent.indexOf("Blue Side GAGNE") !== -1, "J-8 FIN : \u00ab Blue Side GAGNE \u00bb");
  check(element("fin-motif").textContent.indexOf("r\u00e9v\u00e9l\u00e9s") !== -1, "J-8 FIN : raison \u00ab \u2026mots r\u00e9v\u00e9l\u00e9s \u00bb");
  check(element("fin-score").textContent.indexOf("9") !== -1 &&
        element("fin-score").textContent.indexOf("3") !== -1, "J-8 FIN : score final affich\u00e9");
  check(element("bande-tour").textContent === "Partie termin\u00e9e",
        "J-8 D-032 bandeau : FIN \u2192 \u00ab Partie termin\u00e9e \u00bb");
  check(element("btn-rejouer").disabled === false, "J-8 FIN : \u00ab Rejouer \u00bb ACTIF");
  const nEm7 = emissions.length;
  elements["tuile-2"].listeners["click"]();
  check(emissions.length === nEm7, "J-8 FIN : clic tuile = RIEN envoy\u00e9 (inactives)");

  // \u2500\u2500 J-9 : \u00ab Rejouer \u00bb \u2192 intention \u2192 retourLobby \u2192 \u00e9cran lobby \u2500\u2500
  const nEm8 = emissions.length;
  element("btn-rejouer").listeners["click"]();
  check(emissions.length === nEm8 + 1 && emissions[nEm8].evt === "rejouer",
        "J-9 clic \u00ab Rejouer \u00bb : UNE intention \u00ab rejouer \u00bb");
  emissions[nEm8].cb({ ok: true, message: "Retour au lobby !" });
  check(element("toast").textContent === "Retour au lobby !", "J-9 \u00ab rejouer \u00bb accept\u00e9 : message TEL QUEL");
  leSocket.listeners["retourLobby"]({ code: "ABCD" });
  check(element("ecran-lobby").classList.contains("visible") &&
        !element("ecran-partie").classList.contains("visible"),
        "J-9 \u00ab retourLobby \u00bb : \u00e9cran LOBBY visible, \u00e9cran jeu masqu\u00e9 (D-022)");

  // \u2500\u2500 Bonus : \u00ab partieTerminee \u00bb (R7) = retour \u00e0 l'\u00e9cran d'entr\u00e9e \u2500\u2500
  leSocket.listeners["partie"](vueAgent());
  leSocket.listeners["partieTerminee"]({ motif: "Un joueur s'est d\u00e9connect\u00e9 : la partie est annul\u00e9e.", code: "ABCD" });
  check(element("ecran-fin").classList.contains("visible") &&
        !element("ecran-partie").classList.contains("visible"),
        "R7 \u00ab partieTerminee \u00bb : retour \u00e0 l'\u00e9cran fin (connexion perdue), jeu masqu\u00e9");

  console.log("\nFaux-navigateur plateau : " + ok + " OK / " + ko + " KO");
  process.exit(ko > 0 ? 1 : 0);
})();
