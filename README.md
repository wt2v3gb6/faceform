# Faceform

[Odpri Faceform](https://wt2v3gb6.github.io/faceform/)

Faceform primerja selfie z 492 referenčnimi slikami iz projekta [sidstuff/phenotypes](https://github.com/sidstuff/phenotypes). Model najprej oceni skupino f ali m. Izbiro lahko uporabnik popravi. Osnova ocene je kosinusna podobnost obraznih vektorjev. Fotografije uporabnikov ostanejo v brskalniku.

Uporabnik lahko izbere do tri posnetke iste osebe. Program združi obrazne vektorje iz vseh sprejetih posnetkov. Za vsako razmerje nosu uporabi osrednjo vrednost meritev, izrazito neskladne meritve pa lahko izpusti. Posnetke s preveč različnimi obraznimi vektorji zazna s privzetim pragom razdalje iz face-api.js.

Vrstni red dopolnijo strukturirane lastnosti iz [opisov Human Phenotypes](https://phenotypes.net/about). Barvo oči lahko program predlaga, če je vzorec obeh šarenic dovolj jasen. Barvo in teksturo las lahko izbere uporabnik. Kadar opis dopušča več vrednosti, je vpliv ujemanja manjši. Lastnosti brez podatka nimajo vpliva na oceno.

Nos se meri na primernem posnetku od spredaj. Samodejna primerjava uporabi razmerji med širino nosu in obraza ter med dolžino nosu in razdaljo od korena nosu do brade. Primerja ju z enakima razmerjema na referenčni fotografiji. Če za referenco manjka meritev, ima primerjava z opisom manjšo težo. Uporabnik lahko posamezno meritev izključi ali ročno izbere kategorijo za primerjavo z opisom. Obliko nosu s strani prav tako izbere ročno.

Rezultat je sestavljena ocena vizualne podobnosti. Pozitivni signali imajo pri visokih ocenah manj prostora za povečanje, neskladja pa oceno znižajo. Mere nosu so približne in lahko odstopajo zaradi kota ali razdalje kamere.

Za lokalni zagon uporabi `npx serve .`.

Za osvežitev podatkov iz opisov zaženi `python scripts/build-traits.py`.

Za ponovni izračun referenčnih mer uporabi `node scripts/build-nose-reference.cjs <razširjena-mapa-phenotypes-master>`. Skripta uporablja Playwright in Microsoft Edge.

