// ==============================================================================
//  Codenames LoL — Phase 1.6 — Jouer au terminal (Marina vs robot)
// ----------------------------------------------------------------------------
//  SPEC v2 (figée le 26/11 avec Marina) — voir carnet de bord, section 8.
//
//  Principe :
//   - Nouveau fichier qui RÉUTILISE generer-plateau.js et moteur-tour.js
//     sans les modifier (le moteur est validé 49/49 : on lui fait confiance).
//   - Saisie au clavier via readline (bibliothèque intégrée à Node :
//     rien à installer).
//
//  Règles de l'interface (spec v2) :
//   J1. Choix d'équipe au démarrage : « blue » ou « red », insensible aux
//       majuscules et aux espaces de bord (trim). Toute autre réponse :
//       message clair + re-saisie.
//       Le joueur est à la fois ESPION et AGENT de sa propre équipe :
//       il voit les positions de SES mots (vue espion) en début de partie.
//   J2. Indice au format STRICT : « mot N » (un seul espace, N entier
//       sans zéro devant). Non conforme ou D-012 violée -> message clair
//       + re-saisie. Les tolérances (D-014, espaces multiples...) sont
//       reportées à la Phase 3 (saisie guidée par le navigateur).
//   J3. Sélection : un entier entre 1 et 25. Non conforme, inconnu ou
//       déjà révélée -> message clair + re-saisie (la D-011 engageante
//       est appliquée par le moteur, seulement sur une tuile valide).
//   J4. Plateau vivant : réaffiché après CHAQUE révélation.
//       Case révélée : mot + code couleur (B/R/N/A).
//       Case cachée  : mot seul + « - ». (En jeu, l'agent ne voit pas
//       les couleurs des cases non révélées : c'est le jeu.)
//   J5. Robot adverse totalement ouvert : le terminal raconte SON
//       raisonnement. Le robot (espion + agent) joue AU HASARD.
//       Artifice assumé (D-013) : il n'a pas de cerveau. Le but de la
//       1.6 = tester le moteur en conditions réelles, pas le battre.
//       SÉCURITÉ : le raisonnement du robot ne révèle JAMAIS la couleur
//       de la tuile avant le message du moteur (pas de triche involontaire).
//   J6. Fin de partie : les 3 issues du moteur sont EXHAUSTIVES (D-015,
//       prouvé par énumération : 8+7+7 = 22 tuiles « inactives » max,
//       donc la 23e tuile révélée est mécaniquement un 9e mot, un 8e mot
//       ou l'assassin). AUCUNE règle de secours. Le programme CONTRÔLE
//       cet invariant à chaque révélation : > 23 tuiles -> « BUG
//       DÉTECTÉ » + arrêt en code 1 (filet de sécurité gratuit).
//   J7. Commande : node jouer.js. En fin de partie : « Rejouer ? » ->
//       relance un node jouer.js propre. « q » à n'importe quel prompt =
//       quitter proprement (code 0).
// ==============================================================================

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { genererPlateau } = require("./generer-plateau.js");
const {
  creerPartie,
  donnerIndice,
  selectionner,
  motsReveles,
  motsRestants,
} = require("./moteur-tour.js");

// --- Constantes d'affichage -----------------------------------------------------
const NOMS = { blue: "Blue Side", red: "Red Side" };
const AUTRE = { blue: "red", red: "blue" };
const CODE = { blue: "B", red: "R", neutral: "N", assassin: "A" };

// --- J1a : lecture du pool (mots.txt) — mêmes règles que Phase 1.2/1.3 ----------
function chargerPool() {
  const poolFile = path.join(__dirname, "mots.txt");
  let lignes;
  try {
    lignes = fs.readFileSync(poolFile, "utf8").split(/\r?\n/);
  } catch (e) {
    console.error("✗ Impossible de lire le fichier de mots (mots.txt).");
    console.error("  Ajoute un fichier mots.txt (un mot par ligne, au moins 25 mots) à côté du script.");
    process.exit(1);
  }
  const pool = lignes.map((l) => l.trim()).filter(Boolean);
  if (new Set(pool).size < 25) {
    console.error("✗ Trop peu de mots distincts : " + new Set(pool).size + " trouvés, il en faut au moins 25.");
    process.exit(1);
  }
  return pool;
}

// --- Aides -----------------------------------------------------------------------
function tuilesRevelees(partie) {
  return partie.plateau.filter((t) => t.revelee).length;
}

function demander(rl, question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

// J4 : plateau vivant + compteur + indice en cours.
function afficherPlateau(partie, equipeJoueur) {
  console.log("");
  console.log("  ┌ VUE AGENTS (" + NOMS[equipeJoueur] + ") ─────────────────");
  for (let ligne = 0; ligne < 5; ligne++) {
    const cellules = [];
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) {
      const t = partie.plateau.find((x) => x.id === id);
      const etat = t.revelee ? CODE[t.couleur] : "-";
      cellules.push(" " + String(id).padStart(2) + " " + (t.mot + " " + etat).padEnd(14));
    }
    console.log("  |" + cellules.join("|"));
  }
  console.log("  ├─────────────────────────────────────────────────────────");
  console.log("  | B=Blue Side  R=Red Side  N=neutre  A=assassin  (-)=non révélée |");
  console.log("  └─────────────────────────────────────────────────────────");
  const b = motsReveles(partie, "blue") + "/" + partie.objectif.blue;
  const r = motsReveles(partie, "red") + "/" + partie.objectif.red;
  let etat = "  Compteur : " + NOMS.blue + " " + b + "   " + NOMS.red + " " + r +
    "   |   Tuiles révélées : " + tuilesRevelees(partie) + " sur 25";
  if (partie.indiceActif) {
    etat += "\n  Indice en cours : « " + partie.indiceActif.mot + " » x" +
      partie.indiceActif.nombre + " — " + partie.bonnesDuTour + " bonne(s) pour l'instant";
  }
  console.log(etat);
}

// --- Programme principal ----------------------------------------------------------
async function main() {
  const pool = chargerPool();

  console.log("────────────────────────────────────────────────────");
  console.log("  CODENAMES LoL — Phase 1.6 : jouer au terminal");
  console.log("────────────────────────────────────────────────────");
  console.log("  Pool de mots : " + pool.length + " mots (mots.txt)");
  console.log("");
  console.log("  Tu es ESPION + AGENT de ta propre équipe : tu verras");
  console.log("  les positions de TES mots en début de partie (vue espion).");
  console.log("  Le robot joue l'autre équipe (au hasard, sans cerveau).");
  console.log("");

  const partie = creerPartie(pool);

  // ---- J1 : choix d'équipe (re-saisie jusqu'à validité) ----
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let volontaire = false;
  const quitter = (code) => {
    volontaire = true;
    rl.close();
    process.exit(code);
  };
  // Si l'entrée est coupée en cours de partie (ex: Ctrl+D / pipe fermée),
  // on ne reste pas bloqué : fin propre, code 3.
  rl.on("close", () => {
    if (!volontaire) {
      console.log("\n  Entrée fermée — fin de session.");
      process.exit(3);
    }
  });
  let equipeJoueur;
  while (!equipeJoueur) {
    const saisie = (await demander(rl, "  Ton équipe : blue ou red ? ")).trim().toLowerCase();
    if (saisie === "blue" || saisie === "red") {
      equipeJoueur = saisie;
    } else if (saisie === "q") {
      console.log("  Au revoir !");
      return quitter(0);
    } else {
      console.log("  ✗ Réponse inattendue : « " + saisie + " ». Tape « blue » ou « red » (q pour quitter).");
    }
  }

  console.log("");
  console.log("  ▶ " + NOMS[partie.couleur9] + " a " + partie.objectif[partie.couleur9] + " mots et COMMENCE.");
  console.log("  ▶ Tu joues " + NOMS[equipeJoueur] + " (" + partie.objectif[equipeJoueur] + " mots à faire deviner).");
  console.log("  ▶ Le robot joue " + NOMS[AUTRE[equipeJoueur]] + ".");
  console.log("");
  console.log("  ┌ VUE ESPION DE " + NOMS[equipeJoueur].toUpperCase() + " ────────────────");
  console.log("  │ Tes mots sont aux positions : " +
    partie.plateau.filter((t) => t.couleur === equipeJoueur).map((t) => t.id).join(", ") + ".");
  console.log("  │ (Repère de départ : pendant la partie, tu verras le plateau en 5×5.)");
  console.log("  └─────────────────────────────────────────────────────────");
  afficherPlateau(partie, equipeJoueur);

  // ---- Boucle principale : une itération = une action (indice OU sélection) ----
  let garde = 0;
  while (!partie.fin) {
    if (++garde > 300) {
      console.error("✗ Boucle anormalement longue — bug détecté, arrêt.");
      process.exit(1);
    }

    const auJoueur = partie.equipeATour === equipeJoueur;

    // --- État INDICE ---
    if (partie.etat === "INDICE") {
      if (auJoueur) {
        // J2 : indice du joueur, format strict, re-saisie en boucle.
        const restants = motsRestants(partie, equipeJoueur);
        console.log("");
        console.log("── À TOI (" + NOMS[equipeJoueur] + ") — donne l'indice ─────────");
        console.log("  (" + restants + " mot(s) à faire deviner. Format strict : « mot N », un seul espace.)");
        let res;
        while (true) {
          const saisie = (await demander(rl, "  Indice > ")).trim();
          if (saisie.toLowerCase() === "q") {
            console.log("  Au revoir !");
            return quitter(0);
          }
          const m = saisie.match(/^(\S+) (\S+)$/);
          if (!m) {
            console.log("  ✗ Format non conforme : « " + saisie + " ». Attendu : « mot N » (un seul espace).");
            continue;
          }
          res = donnerIndice(partie, m[1], m[2]);
          if (!res.ok) {
            console.log("  ✗ " + res.message);
            continue;
          }
          break;
        }
        console.log("  " + res.message);
      } else {
        // J5 : indice du robot — aléatoire, entièrement expliqué, jamais refusé.
        const eq = partie.equipeATour;
        const restants = motsRestants(partie, eq);
        const horsPlateau = pool.filter((w) => !partie.plateau.some((t) => t.mot === w));
        const mot = horsPlateau[Math.floor(Math.random() * horsPlateau.length)];
        const N = Math.min(2, restants);
        console.log("");
        console.log("── ROBOT (" + NOMS[eq] + ") — donne l'indice ───────────────────");
        console.log("  Robot (espion) : indice « " + mot + " » x" + N +
          "  (mot hors plateau, N = min(2, restants) — artifice D-013)");
        const res = donnerIndice(partie, mot, N);
        if (!res.ok) {
          console.error("✗ Le robot s'est fait refuser son propre indice — BUG DÉTECTÉ : " + res.message);
          process.exit(1);
        }
        console.log("  " + res.message);
      }
    }

    // --- État SELECTION ---
    else if (partie.etat === "SELECTION") {
      if (auJoueur) {
        // J3 : sélection du joueur, re-saisie en boucle.
        let res;
        while (true) {
          const saisie = (await demander(rl, "  Sélection (position 1-25) > ")).trim();
          if (saisie.toLowerCase() === "q") {
            console.log("  Au revoir !");
            return quitter(0);
          }
          if (!/^\d{1,2}$/.test(saisie) || Number(saisie) < 1 || Number(saisie) > 25) {
            console.log("  ✗ Réponse non conforme : « " + saisie + " ». Tape un entier entre 1 et 25.");
            continue;
          }
          res = selectionner(partie, Number(saisie));
          if (!res.ok) {
            console.log("  ✗ " + res.message);
            continue;
          }
          break;
        }
        console.log("  " + res.message);
      } else {
        // J5 : sélection du robot — aléatoire, expliquée SANS révéler la couleur
        // avant le verdict du moteur (pas de triche involontaire par l'affichage).
        const eq = partie.equipeATour;
        const ouvertes = partie.plateau.filter((t) => !t.revelee);
        const cible = ouvertes[Math.floor(Math.random() * ouvertes.length)];
        console.log("  Robot (agent) : « " + cible.mot + " » (au hasard parmi " +
          ouvertes.length + " tuiles cachées — artifice D-013)");
        const res = selectionner(partie, cible.id);
        if (!res.ok) {
          console.error("✗ Le robot s'est fait refuser sa propre sélection — BUG DÉTECTÉ : " + res.message);
          process.exit(1);
        }
        console.log("  " + res.message);
      }
    }

    else {
      console.error("✗ État inattendu « " + partie.etat + " » — BUG DÉTECTÉ.");
      process.exit(1);
    }

    // ---- J6 / D-015 : l'invariant des 23 tuiles, contrôlé en direct ----
    if (tuilesRevelees(partie) > 23) {
      console.error("✗ BUG DÉTECTÉ : " + tuilesRevelees(partie) +
        " tuiles révélées — D-015 dit que la partie doit finir à la 23e au plus tard.");
      afficherPlateau(partie, equipeJoueur);
      process.exit(1);
    }

    // ---- J4 : plateau vivant après chaque action ----
    if (!partie.fin) {
      afficherPlateau(partie, equipeJoueur);
    }
  }

  // ---- Fin de partie : J6 ----
  console.log("");
  console.log("════════════════════════════════════════════════════════");
  const joueurAGagne = partie.fin.vainqueur === equipeJoueur;
  if (joueurAGagne) {
    console.log("  🏆 " + NOMS[equipeJoueur] + " GAGNE" +
      (partie.fin.raison === "assassin" ? " — l'assassin a été révélé par le robot !"
                                        : " — tous ses mots sont révélés !") + " BRAVO !");
  } else {
    console.log("  💀 " + NOMS[equipeJoueur] + " PERD" +
      (partie.fin.raison === "assassin" ? " — c'est TON équipe qui a révélé l'assassin."
                                        : " — le robot a tous ses mots révélés."));
  }
  console.log("════════════════════════════════════════════════════════");
  console.log("  Tuiles révélées : " + tuilesRevelees(partie) + " sur 25  (D-015 : max 23 ✔)");
  console.log("");
  console.log("  ┌ PLATEAU FINAL ──────────────────────────────────────");
  for (let ligne = 0; ligne < 5; ligne++) {
    const cellules = [];
    for (let id = ligne * 5 + 1; id <= ligne * 5 + 5; id++) {
      const t = partie.plateau.find((x) => x.id === id);
      cellules.push(" " + String(id).padStart(2) + " " + (t.mot + " " + CODE[t.couleur]).padEnd(14));
    }
    console.log("  |" + cellules.join("|"));
  }
  console.log("  └─────────────────────────────────────────────────────────");
  console.log("");

  const rejouer = (await demander(rl, "  Rejouer ? (oui/non) > ")).trim().toLowerCase();
  volontaire = true;
  rl.close();
  if (rejouer === "oui") {
    console.log("  Nouvelle partie en cours...");
    console.log("");
    const { spawnSync } = require("child_process");
    const r = spawnSync(process.execPath, [__filename], { stdio: "inherit" });
    process.exit(r.status);
  }
  console.log("  Merci d'avoir joué !");
  process.exit(0);
}

main();
