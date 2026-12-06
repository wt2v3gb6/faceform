# Faceform

[Odpri Faceform](https://wt2v3gb6.github.io/faceform/)

Faceform primerja selfie z 492 referenčnimi slikami iz projekta [sidstuff/phenotypes](https://github.com/sidstuff/phenotypes). Model najprej oceni skupino f ali m. Izbiro lahko uporabnik popravi. Zadetki so razvrščeni po kosinusni podobnosti obraznih vektorjev. Fotografije uporabnikov ostanejo v brskalniku.

Vrstni red dopolnijo strukturirane lastnosti iz [opisov Human Phenotypes](https://phenotypes.net/about). Barvo oči lahko program predlaga, če je vzorec obeh šarenic dovolj jasen. Barvo in teksturo las lahko izbere uporabnik. Ujemanje z opisom lahko doda do 8 odstotnih točk za oči, 8 za teksturo las in 4 za barvo las. Razlika odvzame toliko točk. Kadar opis dopušča več vrednosti, je bonus manjši. Lastnosti brez podatka nimajo vpliva na oceno.

Nos se meri na primernem posnetku od spredaj. Prikažejo se razmerja med širino nosu in obraza, med dolžino nosu in razdaljo od korena nosu do brade ter med širino in dolžino nosu. Predlagani kategoriji širine in dolžine lahko uporabnik popravi. Obliko nosnega profila izbere ročno. Največji vplivi na oceno so 6 točk za širino, 5 za dolžino in 4 za profil. Razlika med sosednjima kategorijama širine ali dolžine odvzame polovico ustreznih točk.

Za lokalni zagon uporabi `npx serve .`.

Za osvežitev podatkov iz opisov zaženi `python scripts/build-traits.py`.

