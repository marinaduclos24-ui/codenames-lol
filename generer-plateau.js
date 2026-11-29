// ============================================================================
//  Codenames LoL — Phase 1.2 — Génération du plateau
// ----------------------------------------------------------------------------
//  SPEC v1.1 (figée avec Marina)
//  ----------------------------------------------------------------------------
//  genererPlateau(pool)
//    Entrée : liste de mots (strings)
//    Sortie : { plateau: [25 tuiles], couleur9: "blue" | "red" }
//
//  Le plateau DOIT satisfaire TOUTES ces conditions :
//   1. Exactement 25 tuiles.
//   2. Répartition : 9 d'une couleur, 8 de l'autre, 7 neutral, 1 assassin.
//      couleur9 indique laquelle des deux couleurs en a 9.
//   3. 25 mots différents (aucun doublon).
//   4. ids uniques, de 1 à 25.
//   5. Toutes les tuiles : revelee = false.
//   6. Tirage aléatoire : positions des couleurs aléatoires, couleur9 pile/face,
//      ET mots et couleurs tirés INDÉPENDAMMENT l'un de l'autre.
//   7. Si pool < 25 mots distincts -> la fonction REFUSE avec une erreur claire.
//
//  Programme (node generer-plateau.js)
//   8.  Lit le fichier du pool (mots.txt, un mot par ligne).
//   9.  Si fichier absent ou < 25 mots -> message clair + arrêt sans crash.
//   10. Sinon génère un plateau et l'affiche en grille 5x5 lisible.
// ============================================================================

const fs = require("fs");
const path = require("path");

// --- Outil : mélange aléatoire (Fisher-Yates), sans muter l'original --------
function melanger(liste) {
  const copie = liste.slice();
  for (let i = copie.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copie[i], copie[j]] = [copie[j], copie[i]];
  }
  return copie;
}

// --- FONCTION PURE ----------------------------------------------------------
function genererPlateau(pool) {
  // (7) Contrôle de l'entrée : on compte les mots DISTINCTS.
  const motsUniques = [...new Set(pool.map((m) => m.trim()).filter(Boolean))];
  if (motsUniques.length < 25) {
    throw new Error(
      `Plateau impossible : ${motsUniques.length} mot(s) distinct(s) dans le pool, il en faut au moins 25.`
    );
  }

  // (2) Qui a 9 ? Tirage pile/face.
  const couleur9 = Math.random() < 0.5 ? "blue" : "red";
  const couleur8 = couleur9 === "blue" ? "red" : "blue";

  // (2) La "carte plateau" : la liste des 25 couleurs, avant mélange.
  const couleurs = [
    ...Array(9).fill(couleur9),
    ...Array(8).fill(couleur8),
    ...Array(7).fill("neutral"),
    ...Array(1).fill("assassin"),
  ];

  // (6) INDÉPENDANCE : on tire les 25 mots ET les 25 couleurs chacun de leur
  // côté, aléatoirement, et on les associe seulement par position.
  //  -> c'est exactement la mécanique du jeu physique (cartes blanches +
  //     insert coloré, mis en correspondance par la position).
  const motsTires = melanger(motsUniques).slice(0, 25); // (3) 25 mots différents
  const couleursTirees = melanger(couleurs);            // (6) positions aléatoires

  // (1)(4)(5) On assemble les 25 tuiles, id 1..25, revelee = false.
  const plateau = motsTires.map((mot, i) => ({
    id: i + 1,
    mot,
    couleur: couleursTirees[i],
    revelee: false,
  }));

  return { plateau, couleur9 };
}

module.exports = { genererPlateau };

// --- PROGRAMME (uniquement si on lance ce fichier directement) -------------
// (Node n'exécute ce bloc que si c'est ce fichier qu'on a lancé, pas s'il est
// "exigé" par un autre fichier — comme nos futurs tests.)
if (require.main === module) {
  const poolFile = path.join(__dirname, "mots.txt");

  // (8) Lecture du pool.
  let lignes;
  try {
    lignes = fs.readFileSync(poolFile, "utf8").split(/\r?\n/);
  } catch (e) {
    console.error("✗ Impossible de lire le fichier de mots (mots.txt).");
    console.error("  Ajoute un fichier mots.txt (un mot par ligne) à côté du script,");
    console.error("  avec au moins 25 mots.");
    process.exit(1);
  }
  const pool = lignes.map((l) => l.trim()).filter(Boolean);

  // (9) Contrôle du nombre de mots.
  if (pool.length < 25) {
    console.error(`✗ Trop peu de mots : ${pool.length} trouvés, il en faut au moins 25.`);
    console.error("  Ajoute plus de mots dans mots.txt pour jouer.");
    process.exit(1);
  }

  // (10) Génération + affichage.
  const { plateau, couleur9 } = genererPlateau(pool);

  const CODE = { blue: "B", red: "R", neutral: "N", assassin: "A" };
  const eq9 = couleur9 === "blue" ? "Blue Side (B)" : "Red Side (R)";

  const parId = {};
  plateau.forEach((t) => (parId[t.id] = t));

  console.log("────────────────────────────────────────────────");
  console.log("  CODENAMES LoL — plateau généré (Phase 1.2)");
  console.log("────────────────────────────────────────────────");
  console.log("  Equipe a 9 mots (commence) :", eq9);
  console.log("");
  console.log("  Vue INSERT (positions + couleurs, comme le plateau du jeu) :");
  console.log("        col1  col2  col3  col4  col5");
  for (let ligne = 0; ligne < 5; ligne++) {
    let r = "  pos " + (ligne * 5 + 1) + "-";
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) {
      r += String(id).padEnd(4) + CODE[parId[id].couleur].padEnd(5);
    }
    console.log(r.trimEnd());
  }
  console.log("");
  console.log("  Vue ESPION COMPLETE (mots + couleurs) :");
  for (let ligne = 0; ligne < 5; ligne++) {
    const cellules = [];
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) {
      const t = parId[id];
      cellules.push((t.mot + "(" + CODE[t.couleur] + ")").padEnd(15));
    }
    console.log("  " + cellules.join(""));
  }

  console.log("");
  console.log("  Vue AGENTS (les mots, même ordre de positions) :");
  for (let ligne = 0; ligne < 5; ligne++) {
    const mots = [];
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) mots.push(parId[id].mot);
    console.log("  " + mots.join(" - "));
  }

  const compte = {};
  plateau.forEach((t) => (compte[t.couleur] = (compte[t.couleur] || 0) + 1));
  console.log("");
  console.log(
    "  Repartition : B=" + compte.blue + "  R=" + compte.red +
    "  N=" + compte.neutral + "  A=" + compte.assassin
  );
  console.log("  B=Blue Side  R=Red Side  N=neutre  A=assassin");
  console.log("────────────────────────────────────────────────");
}
