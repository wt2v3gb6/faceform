# Faceform

[Odpri Faceform](https://wt2v3gb6.github.io/faceform/)

Faceform primerja selfie z 492 referenčnimi slikami iz projekta [sidstuff/phenotypes](https://github.com/sidstuff/phenotypes). Model najprej oceni skupino f ali m. Izbiro lahko uporabnik popravi. Osnova ocene je kosinusna podobnost obraznih vektorjev. Fotografije uporabnikov ostanejo v brskalniku.

Uporabnik lahko izbere do tri posnetke iste osebe. Program združi obrazne vektorje iz vseh sprejetih posnetkov. Posnetke s preveč različnimi obraznimi vektorji zazna s privzetim pragom razdalje iz face-api.js.

Razmik oči, relativno širino lic in zoženje čeljusti program primerja z enakimi razmerji iz referenčnih slik. Za mere izbere najprimernejši posnetek glede na velikost in simetrijo zaznanega obraza ter ostrino. Če je obraz premajhen, odrezan ali preveč obrnjen, je vpliv mer pri tem posnetku izpuščen.

Obris čela, lic, čeljusti in brade temelji na obraznih točkah MediaPipe. Program ga lokalno prilagodi jasnim robovom na sliki. Za razvrstitev primerja širine obrisa na osmih višinah, širino med robovoma čela ter položaj in oba kota čeljusti. Kota sta ocenjena iz vidnega zavoja čeljusti na posnetku od spredaj. Če obris ni dovolj zanesljiv ali za referenco manjka, se ta del ocene izpusti.

Vrstni red dopolnijo strukturirane lastnosti iz [opisov Human Phenotypes](https://phenotypes.net/about). Barvo oči lahko program predlaga, če je vzorec obeh šarenic dovolj jasen. Barvo in teksturo las lahko izbere uporabnik. Kadar opis dopušča več vrednosti, je vpliv ujemanja manjši. Lastnosti brez podatka nimajo vpliva na oceno.

Ton kože je približna ocena vidne svetlosti iz več mest na obeh licih, med nosom, usti in robom obraza. Ocena temelji na ujemajočih se meritvah. Pri neenakomerni osvetlitvi ali neskladnih posnetkih je lahko izpuščena. Uporabnik jo lahko popravi ali izključi. Enako izmerjena svetlost na referenčnih slikah ima majhen vpliv na vrstni red.

Približno območje lahko uporabnik označi na zemljevidu. Izbor ostane v brskalniku. Prednost je omejena na dve točki oziroma na polovico razlike do 100. Odvisna je od razdalje do najbližje označene celice na [zgodovinskem zemljevidu reference](https://phenotypes.net/) in postopno pade na nič pri 4000 km. Pri razliki do ene točke med prvima zadetkoma vmesnik pokaže, da sta oceni blizu. Podlaga zemljevida uporablja poenostavljene obrise [Natural Earth](https://www.naturalearthdata.com/about/) prek paketa world-atlas 2.0.2.

Za lokalni zagon uporabi `npx serve .`.

Za osvežitev podatkov iz opisov zaženi `python scripts/build-traits.py`.

Za ponovni izračun proporcev referenčnih obrazov zaženi `node scripts/build-face-reference.cjs <razširjena-mapa-phenotypes-master>`. Skripta uporablja Playwright in Microsoft Edge.

Za ponovni izračun referenčnih tonov kože isti ukaz zaženi z možnostjo `--skin`.

Za ponovni izračun referenčnih obrisov isti ukaz zaženi z možnostjo `--outline`.

Za ponovni izračun geografskih celic uporabi `python scripts/build-geography.py <začasna-mapa>`. Skripta uporablja Pillow.

