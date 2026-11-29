// ============================================================================
//  Codenames LoL - Phase 1.3 - Moteur du tour
// ----------------------------------------------------------------------------
//  SPEC v1.0 (figee le 26/11 avec Marina) - voir carnet de bord, section 5.
//
//  Le moteur expose 4 fonctions :
//
//    creerPartie(source)
//      source = pool de mots (tableau, on tire un plateau) OU
//               { plateau, couleur9 } pret a jouer (pour les tests).
//      Retourne l'etat complet de la partie.
//
//    donnerIndice(partie, mot, nombre)
//      Autorise uniquement quand etat = "INDICE" (debut de tour).
//      D-012 : nombre entier avec 1 <= nombre <= mots restants de SA equipe.
//      D-012 : le mot ne doit pas etre l'un des 25 mots du plateau.
//      Un indice non conforme est REFUSE : rien ne change, on retente.
//
//    selectionner(partie, idTuile)
//      Autorise uniquement quand etat = "SELECTION". La tuile doit exister
//      et ne pas etre revelee. La selection est ENGAGEANTE (D-011) : la
//      tuile se revele immediatement, et le resultat s'applique dans
//      l'ordre STRICT de l'arbre :
//        (1) tuile assassin           -> l'equipe qui a selectionne PERD
//        (2) tous les mots d'une      -> elle GAGNE
//            equipe reveles           (memes si c'est l'ADVERSAIRE qui
//                                     a retourné le dernier mot)
//        (3) mauvaise selection       -> TOUR TERMINE
//            (neutre ou couleur      (on ne va PAS jusqu'au nombre N)
//            adverse)
//        (4) bonne selection :
//            a. N bonnes atteintes    -> TOUR TERMINE
//            b. sinon                 -> on continue a selectionner
//      "Tour termine" = l'autre equipe devient active, etat = "INDICE".
//
//    resumer(partie)
//      Retourne des lignes de texte decrivant l'etat (pour affichage).
//
//  INVARIANT (garanti par les regles) : la partie se termine a la 23e
//  tuile revelee au plus tard. Il n'existe pas de fin "plateau vide".
//
//  Programme de demonstration : node moteur-tour.js
//    Genere un plateau, affiche les vues, puis un "robot" joue une partie
//    complete (il se trompe parfois a dessein, pour que les mauvaises
//    selections et l'assassin apparaissent aussi dans la partie).
// ============================================================================

const fs = require("fs");
const path = require("path");
const { genererPlateau } = require("./generer-plateau.js");

// --- Constantes -------------------------------------------------------------
const NOMS = { blue: "Blue Side", red: "Red Side" };
const AUTRE = { blue: "red", red: "blue" };

// --- Aides ------------------------------------------------------------------
function couleurNom(c) {
  return { blue: "bleue", red: "rouge", neutral: "neutre", assassin: "NOIRE" }[c];
}

function motsReveles(partie, equipe) {
  return partie.plateau.filter((t) => t.couleur === equipe && t.revelee).length;
}

function motsRestants(partie, equipe) {
  return partie.objectif[equipe] - motsReveles(partie, equipe);
}

// --- creerPartie --------------------------------------------------------------
function creerPartie(source) {
  // Si on recoit un pool de mots (tableau) -> on tire un plateau (Phase 1.2).
  // Si on recoit { plateau, couleur9 } -> on l'utilise tel quel (tests).
  const { plateau, couleur9 } = Array.isArray(source)
    ? genererPlateau(source)
    : source;

  const objectif = {};
  objectif[couleur9] = 9;            // l'equipe a 9...
  objectif[AUTRE[couleur9]] = 8;     // ...et l'autre a 8
  const plateauCopie = plateau.map((t) => ({ ...t, revelee: false }));

  return {
    plateau: plateauCopie,
    couleur9,
    objectif,
    equipeATour: couleur9,   // l'equipe a 9 mots commence
    etat: "INDICE",
    indiceActif: null,       // { equipe, mot, nombre }
    bonnesDuTour: 0,         // bonnes selections du tour en cours
    historique: [],          // journal type : indice / selection / revele / fin
    fin: null,               // { vainqueur, raison } quand la partie est terminee
  };
}

// --- donnerIndice -------------------------------------------------------------
function donnerIndice(partie, mot, nombre) {
  if (partie.fin)
    return { ok: false, message: "La partie est terminee." };
  if (partie.etat === "SELECTION")
    return { ok: false, message: "Un indice est deja en cours : terminez le tour avant d'en donner un autre." };

  mot = String(mot || "").trim().toLowerCase();
  nombre = Number(nombre);

  // D-012 : le mot de l'indice ne doit pas etre sur le plateau.
  if (!mot)
    return { ok: false, message: "L'indice doit contenir un mot." };
  const surPlateau = partie.plateau.some((t) => t.mot.toLowerCase() === mot);
  if (surPlateau)
    return { ok: false, message: 'Le mot "' + mot + '" est l\'un des mots du plateau : l\'indice ne peut pas l\'etre aussi.' };

  // D-012 : 1 <= nombre <= mots restants de SA propre equipe.
  const restants = motsRestants(partie, partie.equipeATour);
  if (!Number.isInteger(nombre) || nombre < 1 || nombre > restants)
    return { ok: false, message: "Le nombre doit etre un entier entre 1 et " + restants + " (votre equipe a " + restants + " mot(s) a faire deviner)." };

  partie.indiceActif = { equipe: partie.equipeATour, mot, nombre };
  partie.bonnesDuTour = 0;
  partie.etat = "SELECTION";
  partie.historique.push({ type: "indice", equipe: partie.equipeATour, mot, nombre });
  return { ok: true, message: NOMS[partie.equipeATour] + " joue : indice « " + mot + " » — " + nombre + ". A vos agents !" };
}

// --- selectionner -------------------------------------------------------------
function selectionner(partie, idTuile) {
  if (partie.fin)
    return { ok: false, message: "La partie est terminee." };
  if (partie.etat === "INDICE")
    return { ok: false, message: "Attendez l'indice avant de selectionner." };

  const tuile = partie.plateau.find((t) => t.id === Number(idTuile));
  if (!tuile)
    return { ok: false, message: "Aucune tuile avec l'id " + idTuile + " (ids valides : 1 a 25)." };
  if (tuile.revelee)
    return { ok: false, message: "La tuile N°" + tuile.id + " (" + tuile.mot + ") est deja revelee." };

  const equipe = partie.equipeATour;
  const N = partie.indiceActif.nombre;

  // La selection est engageante (D-011) : la tuile se revele immediatement.
  tuile.revelee = true;
  partie.historique.push({ type: "selection", equipe, idTuile: tuile.id });
  partie.historique.push({ type: "revele", idTuile: tuile.id, mot: tuile.mot, couleur: tuile.couleur });

  // (1) Assassin : l'equipe qui a selectionne PERD.
  if (tuile.couleur === "assassin") {
    const vainqueur = AUTRE[equipe];
    finir(partie, vainqueur, "assassin");
    return {
      ok: true,
      message: "✘ Tuile N°" + tuile.id + " « " + tuile.mot + " » → ASSASSIN ! " + NOMS[equipe] + " perd, " + NOMS[vainqueur] + " GAGNE.",
    };
  }

  // (2) Tous ses mots reveles ? (controle des DEUX equipes)
  for (const eq of ["blue", "red"]) {
    if (motsReveles(partie, eq) >= partie.objectif[eq]) {
      finir(partie, eq, "tousMotsReveles");
      const note = eq === equipe ? "" : " — revele par l'adversaire !";
      return {
        ok: true,
        message: "★ Tuile N°" + tuile.id + " « " + tuile.mot + " » → " + couleurNom(tuile.couleur) + ". " + NOMS[eq] + " a TOUS ses mots reveles" + note + " : " + NOMS[eq] + " GAGNE !",
      };
    }
  }

  // (3) Mauvaise selection (neutre ou couleur adverse) : tour termine.
  if (tuile.couleur !== equipe) {
    terminerTour(partie);
    const quoi = tuile.couleur === "neutral" ? "tuile NEUTRE" : "couleur de " + NOMS[AUTRE[equipe]];
    return {
      ok: true,
      message: "✘ Tuile N°" + tuile.id + " « " + tuile.mot + " » → " + quoi + " : mauvaise selection. Tour termine, " + NOMS[AUTRE[equipe]] + " a vous !",
    };
  }

  // (4) Bonne selection : on compte.
  partie.bonnesDuTour++;
  const bonnes = partie.bonnesDuTour; // capture AVANT la remise a zero du tour
  if (bonnes >= N) {
    terminerTour(partie);
    return {
      ok: true,
      message: "✓ Tuile N°" + tuile.id + " « " + tuile.mot + " » → " + couleurNom(equipe) + " ! Bonne selection (" + bonnes + "/" + N + " : N atteint). Tour termine, " + NOMS[AUTRE[equipe]] + " a vous !",
    };
  }
  const restants = motsRestants(partie, equipe);
  return {
    ok: true,
    message: "✓ Tuile N°" + tuile.id + " « " + tuile.mot + " » → " + couleurNom(equipe) + " ! Bonne selection (" + bonnes + "/" + N + "). " + restants + " mot(s) a faire deviner, continuez !",
  };
}

// --- Helpers de transition -----------------------------------------------------
function terminerTour(partie) {
  partie.equipeATour = AUTRE[partie.equipeATour];
  partie.etat = "INDICE";
  partie.indiceActif = null;
  partie.bonnesDuTour = 0;
}

function finir(partie, vainqueur, raison) {
  partie.etat = "FIN";
  partie.fin = { vainqueur, raison };
  partie.historique.push({ type: "fin", vainqueur, raison });
}

// --- resumer --------------------------------------------------------------------
function resumer(partie) {
  if (partie.fin) {
    const raison = partie.fin.raison === "assassin" ? "assassin revele" : "tous ses mots reveles";
    return ["Partie terminee : " + NOMS[partie.fin.vainqueur] + " gagne (" + raison + ")."];
  }
  const b = motsReveles(partie, "blue") + "/" + partie.objectif.blue;
  const r = motsReveles(partie, "red") + "/" + partie.objectif.red;
  const lignes = [
    "Au tour de " + NOMS[partie.equipeATour] + " — etat : " + partie.etat,
    "Compteur : Blue Side " + b + "   Red Side " + r,
  ];
  if (partie.indiceActif)
    lignes.push("Indice en cours : « " + partie.indiceActif.mot + " » x" + partie.indiceActif.nombre + " — " + partie.bonnesDuTour + " bonne(s) pour l'instant");
  return lignes;
}

module.exports = { creerPartie, donnerIndice, selectionner, resumer, motsReveles, motsRestants };

// --- PROGRAMME DE DEMONSTRATION --------------------------------------------------
// (Node n'execute ce bloc que si c'est CE fichier qu'on a lance directement.)
if (require.main === module) {
  // Lecture du pool (mots.txt, comme en Phase 1.2).
  const poolFile = path.join(__dirname, "mots.txt");
  let lignes;
  try {
    lignes = fs.readFileSync(poolFile, "utf8").split(/\r?\n/);
  } catch (e) {
    console.error("✗ Impossible de lire le fichier de mots (mots.txt).");
    console.error("  Ajoute un fichier mots.txt (un mot par ligne, au moins 25 mots) a cote du script.");
    process.exit(1);
  }
  const pool = lignes.map((l) => l.trim()).filter(Boolean);
  if (pool.length < 25) {
    console.error("✗ Trop peu de mots : " + pool.length + " trouvés, il en faut au moins 25.");
    process.exit(1);
  }

  const partie = creerPartie(pool);
  const CODE = { blue: "B", red: "R", neutral: "N", assassin: "A" };

  console.log("────────────────────────────────────────────────────");
  console.log("  CODENAMES LoL — moteur du tour (Phase 1.3)");
  console.log("────────────────────────────────────────────────────");
  console.log("  Equipe a 9 mots (commence) :", NOMS[partie.couleur9]);
  console.log("");
  console.log("  Vue ESPION (mots + couleurs) :");
  for (let ligne = 0; ligne < 5; ligne++) {
    const cellules = [];
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) {
      const t = partie.plateau.find((x) => x.id === id);
      cellules.push((t.mot + "(" + CODE[t.couleur] + ")").padEnd(15));
    }
    console.log("  " + cellules.join(""));
  }
  console.log("  B=Blue Side  R=Red Side  N=neutre  A=assassin");
  console.log("");
  console.log("  >>> Le robot joue une partie complete (30 % de ses choix");
  console.log("      sont faits a l'aveugle, pour que les erreurs et");
  console.log("      l'assassin apparaissent aussi)...");

  let garde = 0;
  let tour = 0;
  while (!partie.fin) {
    if (partie.etat === "INDICE") {
      tour++;
      const eq = partie.equipeATour;
      const restants = motsRestants(partie, eq);
      // L'espion robot : un mot HORS plateau (D-012) + N = min(2, restants).
      const horsPlateau = pool.filter((m) => !partie.plateau.some((t) => t.mot === m));
      const mot = horsPlateau[Math.floor(Math.random() * horsPlateau.length)];
      const N = Math.min(2, restants);
      console.log("");
      console.log("--- TOUR " + tour + " : " + NOMS[eq] + "  (Blue " + motsReveles(partie, "blue") + "/" + partie.objectif.blue + "  Red " + motsReveles(partie, "red") + "/" + partie.objectif.red + ")");
      console.log("  " + donnerIndice(partie, mot, N).message);
    } else if (partie.etat === "SELECTION") {
      const eq = partie.equipeATour;
      const bonnes = partie.plateau.filter((t) => t.couleur === eq && !t.revelee);
      const aveugle = Math.random() < 0.3; // 30 % : l'agent "se trompe"
      let cible;
      if (!aveugle && bonnes.length > 0) {
        cible = bonnes[Math.floor(Math.random() * bonnes.length)];
      } else {
        const ouvertes = partie.plateau.filter((t) => !t.revelee);
        cible = ouvertes[Math.floor(Math.random() * ouvertes.length)];
      }
      console.log("  " + selectionner(partie, cible.id).message);
    } else {
      break; // securite : ne devrait jamais arriver
    }
    if (++garde > 300) {
      console.error("✗ Boucle anormalement longue — bug detecte, arret.");
      process.exit(1);
    }
  }

  // --- Bilan de fin ---------------------------------------------------------
  const nbRevelees = partie.plateau.filter((t) => t.revelee).length;
  console.log("");
  console.log("────────────────────────────────────────────────────");
  console.log("  " + resumer(partie).join(" "));
  console.log("  Tuiles revelees : " + nbRevelees + "   (invariant : jamais plus de 23)");
  console.log("");
  console.log("  JOURNAL :");
  for (const e of partie.historique) {
    if (e.type === "indice") console.log("  [indice]   " + NOMS[e.equipe] + " : « " + e.mot + " » x" + e.nombre);
    else if (e.type === "selection") console.log("  [select]   " + NOMS[e.equipe] + " designe la N°" + e.idTuile);
    else if (e.type === "revele") console.log("  [revele]   N°" + e.idTuile + " « " + e.mot + " » = " + e.couleur);
    else if (e.type === "fin") console.log("  [FIN]      vainqueur : " + NOMS[e.vainqueur] + " — " + (e.raison === "assassin" ? "assassin revele" : "tous ses mots reveles"));
  }
  console.log("────────────────────────────────────────────────────");
}
