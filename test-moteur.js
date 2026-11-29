// ============================================================================
//  Codenames LoL - Phase 1.3 - Tests du moteur de tour
// ----------------------------------------------------------------------------
//  node test-moteur.js
//  Chaque scenario construit un plateau MANUEL (couleurs connues) pour
//  tester UNE regle a la fois, sans alea. On ne teste pas le tirage ici
//  (c'est le role des tests de la Phase 1.2).
//
//  Plateau manuel : 25 tuiles, ids 1..25
//   9 bleues   : 1  2  3  4  5  6  7  8  9
//   8 rouges   : 10 11 12 13 14 15 16 17
//   7 neutres  : 18 19 20 21 22 23 24
//   1 assassin : 25
//  couleur9 = "blue" -> Blue Side a 9 et commence.
// ============================================================================

const { creerPartie, donnerIndice, selectionner, resumer, motsReveles } = require("./moteur-tour.js");

function plateauManuel() {
  const couleurs = [
    ...Array(9).fill("blue"),
    ...Array(8).fill("red"),
    ...Array(7).fill("neutral"),
    ...Array(1).fill("assassin"),
  ];
  const mots = couleurs.map((c, i) => "mot" + (i + 1));
  return { plateau: mots.map((mot, i) => ({ id: i + 1, mot, couleur: couleurs[i], revelee: false })), couleur9: "blue" };
}

let reussites = 0;
let echecs = 0;
function verifier(titre, condition, detail) {
  if (condition) { reussites++; console.log("  OK  " + titre); }
  else { echecs++; console.log("  ECHEC  " + titre + (detail ? "  -> " + detail : "")); }
}
function section(titre) { console.log("\n== " + titre + " =="); }

// --- 1. Etat initial ------------------------------------------------------
section("1. Etat initial");
let p = creerPartie(plateauManuel());
verifier("etat = INDICE", p.etat === "INDICE");
verifier("Blue Side au tour (elle a 9)", p.equipeATour === "blue");
verifier("objectifs 9/8", p.objectif.blue === 9 && p.objectif.red === 8);
verifier("aucune tuile revelee", p.plateau.every((t) => !t.revelee));

// --- 2. Regles de l'indice (D-012) ----------------------------------------
section("2. Regles de l'indice (D-012)");
let r = donnerIndice(p, "mot3", 3);
verifier("refuse : mot sur le plateau", r.ok === false, r.message);
r = donnerIndice(p, "poissons", 0);
verifier("refuse : N = 0", r.ok === false, r.message);
r = donnerIndice(p, "poissons", 10);
verifier("refuse : N = 10 > 9 restants", r.ok === false, r.message);
verifier("  (message indique le plafond 9)", /entre 1 et 9/.test(r.message));
r = donnerIndice(p, "poissons", 2.5);
verifier("refuse : N non entier", r.ok === false, r.message);
verifier("rien n'a bouge (encore en INDICE)", p.etat === "INDICE");
r = selectionner(p, 3);
verifier("refuse : selectionner avant l'indice", r.ok === false, r.message);
r = donnerIndice(p, "poissons", 2);
verifier("accepte : mot hors plateau + N = 2 <= 9", r.ok === true, r.message);
verifier("etat = SELECTION", p.etat === "SELECTION");

// --- 3. Un tour complet : 2 bonnes puis un blanc ---------------------------
section("3. Un tour : 2 bonnes puis un blanc");
r = selectionner(p, 1);
verifier("tuile 1 = bleue (bonne)", r.ok === true && /bleue/.test(r.message), r.message);
verifier("compteur 1/2", /1\/2/.test(r.message), r.message);
r = selectionner(p, 18);
verifier("tuile 18 = neutre : tour termine (N pas atteint)", r.ok === true && /Tour termine/.test(r.message), r.message);
verifier("Red Side au tour", p.equipeATour === "red");
verifier("etat retourne a INDICE", p.etat === "INDICE");
verifier("tuile 18 bien revelee", p.plateau.find((t) => t.id === 18).revelee === true);

// --- 4. Le plafond de N baisse au fil de la partie --------------------------
section("4. Plafond de N auto-ajuste (D-012)");
r = donnerIndice(p, "fruits", 9); // Red a 8 restants -> N=9 DOIT etre refuse
verifier("refuse : N = 9 > 8 restants de Red", r.ok === false, r.message);
verifier("  (message indique le plafond 8)", /entre 1 et 8/.test(r.message));
r = donnerIndice(p, "fruits", 8);
verifier("accepte : N = 8 = plafond de Red", r.ok === true, r.message);

// --- 5. L'assassin ----------------------------------------------------------
section("5. L'assassin");
r = selectionner(p, 25);
verifier("assassin : message de victoire", r.ok === true && /GAGNE/.test(r.message), r.message);
verifier("Blue gagne (c'etait Red qui a selectionne)", p.fin && p.fin.vainqueur === "blue", JSON.stringify(p.fin));
verifier("raison = assassin", p.fin && p.fin.raison === "assassin");
r = donnerIndice(p, "autre", 1);
verifier("refuse : plus aucun indice apres la fin", r.ok === false);
r = selectionner(p, 10);
verifier("refuse : plus aucune selection apres la fin", r.ok === false);

// --- 6. Victoire par tous les mots reveles ----------------------------------
section("6. Victoire : tous ses mots reveles");
p = creerPartie(plateauManuel());
// Blue joue son 1er tour avec N = 3 : elle revele 3 de ses 9 (tuiles 1, 2, 3)
donnerIndice(p, "poissons", 3);
selectionner(p, 1);
selectionner(p, 2);
selectionner(p, 3); // 3/3 : tour termine
verifier("Blue a revele 3 mots", motsReveles(p, "blue") === 3);
// 6 tours : Red revele UNE rouge (N=1) et Blue revele une de ses 6 restantes
// Red s'arrete a 6/8, Blue finit a 9/9 -> Blue gagne avant Red
for (let k = 0; k < 6; k++) {
  donnerIndice(p, "rouge" + k, 1);
  selectionner(p, 10 + k); // 10..15 = rouges
  donnerIndice(p, "bleu" + k, 1);
  selectionner(p, 4 + k);   // 4..9 = bleues
}
verifier("Red n'a que 6/8 (elle ne gagne pas)", motsReveles(p, "red") === 6 && p.fin.vainqueur !== "red", JSON.stringify(p.fin));
verifier("Blue a gagne quand elle a eu ses 9 mots", p.fin && p.fin.vainqueur === "blue", JSON.stringify(p.fin));
verifier("raison = tousMotsReveles", p.fin && p.fin.raison === "tousMotsReveles");

// --- 7. Victoire revelee par l'ADVERSAIRE ------------------------------------
section("7. Victoire revelee par l'adversaire");
p = creerPartie(plateauManuel());
for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) p.plateau.find((t) => t.id === id).revelee = true;
donnerIndice(p, "der", 1);
selectionner(p, 18); // Blue prend un blanc -> Red au tour
verifier("Red au tour apres le blanc de Blue", p.equipeATour === "red");
donnerIndice(p, "rouge", 1);
r = selectionner(p, 9); // la DERNIERE bleue, prise par RED
verifier("message signale l'adversaire", r.ok === true && /adversaire/.test(r.message), r.message);
verifier("BLUE gagne quand meme !", p.fin && p.fin.vainqueur === "blue", JSON.stringify(p.fin));

// --- 8. L'historique est journalise ------------------------------------------
section("8. Historique (journal type)");
p = creerPartie(plateauManuel());
donnerIndice(p, "poissons", 2);
selectionner(p, 1);
selectionner(p, 2); // N = 2 atteint : le tour se termine ici
const types = p.historique.map((e) => e.type);
verifier("1 entree 'indice'", types.filter((t) => t === "indice").length === 1);
verifier("2 entrees 'selection'", types.filter((t) => t === "selection").length === 2);
verifier("2 entrees 'revele'", types.filter((t) => t === "revele").length === 2);
verifier("tour termine par N atteint : Red au tour", p.equipeATour === "red" && p.etat === "INDICE");
const rev = p.historique.find((e) => e.type === "revele" && e.idTuile === 1);
verifier("revele contient mot + couleur", rev.mot === "mot1" && rev.couleur === "blue");

// --- 9. Invariant : 100 parties a l'aveugle finissent en <= 23 tuiles ----------
section("9. Invariant : 100 parties jouees, toutes finissent en <= 23 tuiles");
let maxRevelees = 0, finsAssassin = 0, finsBleu = 0, finsRouge = 0, nonTerminees = 0;
const pool30 = Array.from({ length: 30 }, (_, i) => "w" + i);
for (let n = 0; n < 100; n++) {
  let q = creerPartie(pool30);
  let garde = 0;
  while (!q.fin && garde++ < 300) {
    if (q.etat === "INDICE") {
      const rest = q.objectif[q.equipeATour] - motsReveles(q, q.equipeATour);
      donnerIndice(q, "indice" + garde, Math.min(2, rest));
    } else {
      const ouvertes = q.plateau.filter((t) => !t.revelee);
      selectionner(q, ouvertes[Math.floor(Math.random() * ouvertes.length)].id);
    }
  }
  if (!q.fin) { nonTerminees++; continue; }
  const nb = q.plateau.filter((t) => t.revelee).length;
  if (nb > 23) { echecs++; console.log("  ECHEC partie finie avec " + nb + " tuiles revelees (!!)"); }
  maxRevelees = Math.max(maxRevelees, nb);
  if (q.fin.raison === "assassin") finsAssassin++;
  if (q.fin.vainqueur === "blue") finsBleu++; else finsRouge++;
}
verifier("100/100 parties ont une issue", nonTerminees === 0, nonTerminees + " partie(s) sans issue");
verifier("aucune partie n'a depasse 23 tuiles (max observe : " + maxRevelees + ")", maxRevelees <= 23);
console.log("  (repartition des issues : assassin=" + finsAssassin + "  victoire bleu=" + finsBleu + "  victoire rouge=" + finsRouge + ")");

// --- 10. Cas limites (Phase 1.4) ----------------------------------------------
section("10. Cas limites (phase 1.4)");
p = creerPartie(plateauManuel());

// C1 : re-selectionner une tuile deja revelee (on a "clicque" deux fois)
donnerIndice(p, "poissons", 1);
selectionner(p, 1); // revelee + N = 1 atteint : tour termine
donnerIndice(p, "fruits", 1);
r = selectionner(p, 1);
verifier("C1 refuse : tuile deja revelee", r.ok === false, r.message);

// C2 : identifiants invalides (0, 26, "abc")
r = selectionner(p, 0);
verifier("C2 refuse : id = 0", r.ok === false, r.message);
r = selectionner(p, 26);
verifier("C2 refuse : id = 26 (hors plateau)", r.ok === false, r.message);
r = selectionner(p, "abc");
verifier('C2 refuse : id = "abc" (pas un nombre)', r.ok === false, r.message);

// C3 : indice vide ou seulement des espaces
p = creerPartie(plateauManuel());
r = donnerIndice(p, "", 1);
verifier("C3 refuse : indice vide", r.ok === false, r.message);
r = donnerIndice(p, "   ", 1);
verifier("C3 refuse : indice = seulement des espaces", r.ok === false, r.message);

// C4 : indice en MAJUSCULES d'un mot du plateau (D-012, insensible a la casse)
p = creerPartie(plateauManuel());
r = donnerIndice(p, "MOT3", 1);
verifier('C4 refuse : "MOT3" = mot3 du plateau, meme en majuscules', r.ok === false, r.message);

// D-014 : le nombre arrive comme du texte (champ en ligne) -> tolere
r = donnerIndice(p, "poissons", "2");
verifier('D-014 accepte : "2" (texte) vaut 2', r.ok === true, r.message);

// --- Bilan --------------------------------------------------------------------
console.log("\n════════════════════════════════════════════");
console.log("  RESULTAT : " + reussites + " reussite(s), " + echecs + " echec(s)");
console.log("════════════════════════════════════════════");
process.exit(echecs > 0 ? 1 : 0);
