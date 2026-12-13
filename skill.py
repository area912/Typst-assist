# Dernière modification : 2026-12-13 10:11 (heure de Paris)
"""« Skill » Typst : ajoute au prompt les fiches utiles à la question (hors-ligne, sans dépendance)."""
import re, unicodedata

MAX_FICHES = 2                                      # petit modèle + petit contexte : rester court

# nom -> (mots-clés sans accents (regex), exemple Typst vérifié)
FICHES = {
    "tableau": (r"tableau|#table|cellule|colonne d'un tableau", """#table(
  columns: (1fr, auto, auto),
  align: (left, center, right),
  table.header([*Article*], [*Qté*], [*Prix*]),
  [Stylo], [2], [3 €],
)"""),
    "figure": (r"image|figure|photo|legende|schema", """#figure(
  image("/images/photo.png", width: 60%),
  caption: [Ma photo],
) <photo>
Voir @photo."""),
    "maths": (r"math|equation|formule|fraction|somme|integrale|matrice|racine|vecteur", """En ligne : $a^2 + b^2 = c^2$. En bloc, avec un espace à l'intérieur des dollars :
$ x = (-b plus.minus sqrt(b^2 - 4 a c)) / (2 a) $
$ sum_(k=1)^n k, quad integral_0^1 x dif x, quad mat(1, 2; 3, 4), quad arrow(u) $"""),
    "page": (r"marge|en-?tete|pied de page|format a[345]|paysage|numero.{0,12}page|saut de page", """#set page(
  paper: "a4", flipped: false,          // flipped: true = paysage
  margin: (x: 2cm, y: 2.5cm),
  header: [Mon rapport],
  numbering: "1 / 1",
)
Page 1
#pagebreak()
Page 2"""),
    "texte": (r"police|taille|couleur|justifi|interligne|centrer|aligne", """#set text(font: "New Computer Modern", size: 12pt, lang: "fr")
#set par(justify: true, leading: 0.8em)
#text(fill: red, weight: "bold")[Important]
#align(center)[Texte centré]"""),
    "titres": (r"titre|chapitre|section|sommaire|table des matieres", """#set heading(numbering: "1.1")
#outline(title: [Sommaire])
= Titre <intro>
== Sous-titre
Voir @intro."""),
    "listes": (r"liste|puce|enumeration", """- puce
  - sous-puce
+ premier
+ deuxième
/ Terme: définition"""),
    "colonnes": (r"colonnes?|grille|grid|cote a cote", """#grid(
  columns: (1fr, 1fr), gutter: 1em,
  [Gauche], [Droite],
)
#columns(2)[Texte réparti sur deux colonnes.]"""),
    "bibliographie": (r"bibliograph|citation|citer|reference biblio", """Comme montré par @dupont2020.
#bibliography("refs.bib", title: [Références])"""),
    "variables": (r"variable|#let|fonctions?\b|boucle|condition|repeter|modele|template", """#let nom = "Alice"
#let encadre(corps) = block(stroke: 1pt, inset: 8pt, radius: 4pt, corps)
#encadre[Bonjour #nom]
#for i in range(1, 4) [Ligne #i \\ ]
#if nom == "Alice" [Oui] else [Non]"""),
}


def plain(s):
    """Minuscules sans accents."""
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))


def skill_for(content):
    """Texte à ajouter au prompt système pour la question posée (vide si rien ne correspond)."""
    q = plain(content.rsplit("Question : ", 1)[-1])  # ignore le fichier joint par ai.js
    scores = {n: len(re.findall(rf"\b(?:{k})", q)) for n, (k, _) in FICHES.items()}
    if scores["tableau"]:
        scores["colonnes"] = 0                       # « tableau à 3 colonnes » n'est pas une grille
    best = sorted((n for n in scores if scores[n]), key=scores.get, reverse=True)[:MAX_FICHES]
    if not best:
        return ""
    return ("\n\nExemples Typst corrects, à imiter :\n"
            + "\n".join(f"```typst\n{FICHES[n][1]}\n```" for n in best))
