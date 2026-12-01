# Implementācija

Publiskā lapa ir Cloudflare Worker. Pārlūks nesaņem chess-results sīkdatnes un nelasa avotu tieši. Visi apmeklētāji dala vienu Durable Object `valters-source-v2`.

## Galvenie faili

| Fails | Loma |
| --- | --- |
| `src/components/valters-app.tsx` | Četras sadaļas, galvene, partiju rindas, nākamās partijas bloks |
| `src/lib/chess/scrape.server.ts` | Meklēšana pēc FIDE, turnīru kartītes, izloze, pretinieka kopsavilkums |
| `src/lib/chess/parse.ts` | HTML pārveidošana par turnīriem, partijām un izlozes rindu |
| `src/lib/chess/types.ts` | `Tournament`, `NextGame`, `OpponentGlance` |
| `src/lib/chess/config.ts` | Spēlētāja vārds, FIDE numurs, turnīri bez FIDE numura, vietas un sporta klases |
| `src/lib/chess/stats.ts` | Tempa noteikšana (`paceOf`) un filtrētā statistika (`scopedDossier`) |
| `src/lib/chess/coordinator.server.ts` | Kopīgā kešatmiņa, intervāli un kļūdu aizture |
| `src/chess-cache.ts` | Durable Object: 10 s gaidīšana uz atjaunošanu, alarm tās pabeigšanai |
| `src/lib/chess/insights.ts` | Statistikas aprēķini: filtri, sērijas, pret stiprākiem/vājākiem, turnīra puses, galdi, sporta klases, atkārtotie pretinieki |
| `src/worker.ts`, `src/lib/edge-cache.ts` | Drošības galvenes un 20 s malas kešs lapai un datu pieprasījumiem |
| `src/lib/chess/sql-store.ts` | Kešatmiņa SQLite: viena rinda katrai avota lapai, vecā formāta pārnešana |

## Lapu izkārtojumi

Kartītes un izlozes kolonnas tiek noteiktas pēc virsraksta rindas (`CRg1b` vai `CRng1b`), nevis pēc fiksētām pozīcijām: organizatoriem atšķiras kolonnas “Gr”, reitingi, starta numuri, klubs un galdiņš. Apli (round-robin) kartītē nav “Bo.” kolonnas, un tā izlozes lapa rāda visas kārtas vienā tabulā zem rindām “Round N”, tāpēc tiek ņemta tikai vajadzīgā kārta. Ja izlozes lapā nav ne starta numuru, ne saišu, Valtera vieta tiek atrasta pēc vārda. 2026-12 audits: 8 citu organizatoru turnīros 5 izlozes lapās parasta partija tika nolasīta kā brīvā kārta; testi `corpus-*` (vārdi aizstāti) to sargā.

## Attīstības sadaļas (2026-12)

Visi aprēķini ir `src/lib/chess/progress.ts`, attēlojums `src/components/extras.tsx`.

- **Sporta klases norma.** LŠF “Sporta klašu un titulu iegūšanas noteikumi” (26.02.2024, papildināti 20.08.2024): IV klasei 60% vai 1. vieta nekvalificētu šahistu turnīrā; III — 75% vai 1. vieta IV klases turnīrā; II — 75% vai 1. vieta III klases turnīrā; Šveices sistēmā vismaz 7 partijas; uzvaras bez spēles neskaita; norma noapaļota līdz pusei punkta (.25 un .75 uz augšu); ātrais šahs der. Turnīra klasi nosaka nosaukums (`classOfName`) vai `SPORT_CLASS`; Valtera pašreizējo klasi — jaunākā chess-results tabula (kolonna pirms vārda). Noteikumu oriģinālā saite vairs nedarbojas; izmantota arhīva kopija, tāpēc pirms svarīga lēmuma jāpārbauda LŠF.
- **Pirmais FIDE reitings (ātrais šahs).** FIDE Rapid and Blitz Rating Regulations (spēkā no 01.03.2024): vismaz 5 partijas pret reitingotiem 26 mēnešos (6.1.4), Ra ar diviem 1800 pretiniekiem un neizšķirtiem (7.2.3), Ru = Ra + dp, ne vairāk kā 2200 (7.2.4), publicē no 1400; nulle pirmajā turnīrā neskaitās (7.2.2). Reitinga turnīrs = turnīra lapā “Rating international” vai FIDE-Event-ID.
- **Dalītā vieta un papildrādītāji** no turnīra tabulas (`parsePlacing`); turnīra laikā arī “ar uzvaru / neizšķirtu” pēc pašreizējiem punktiem.
- **Dienas grafiks** no “Playing schedule” (`art=14`), beigu laiks = pēdējās kārtas sākums + aptuvenais partijas ilgums no laika kontroles.
- **Nākamie turnīri** no `fed.aspx?fed=LAT`, filtrēti pēc Valtera klases līmeņa; “Pieteikts”, ja turnīrs jau ir viņa meklēšanas rezultātos; `.ics` kalendāram.
- **Sērijas** (piemēram, “Build Your Dreams” posmi) grupētas pēc nosaukuma sākuma.
- **Rezultāta attēls** (1080×1350 PNG, `navigator.share` vai lejupielāde).
- **Pretinieka diena**: viņa šī turnīra rezultāti un kopīgie pretinieki ar Valteru.
- **Mērķis turnīram** glabājas tikai šajā ierīcē (`localStorage`).

## Nākamā partija

Aktīvam turnīram vispirms tiek lasīta Valtera kartīte (`art=9`). Ja tajā ir partija bez rezultāta, tā ir nākamais pāris. Papildus tiek lasīta kārtas izloze (`art=2`), lai paņemtu galdiņu, krāsu un kārtas sākuma laiku. Izlozes publicēšanas laiku chess-results nedod, tāpēc lapa to nerāda.

Īstajās chess-results lapās rindas ir `CRg1`/`CRg2` (ne `CRng`), un kolonnas tiek noteiktas pēc galvenes rindas (`CRg1b`: "White", "Result", "Black", "Pts.", "Club/City"); saites ir ar `&amp;snr=`. Ja izlozes lapā redzama cita kārta (vēl neizlozēta kārta), tās vieta netiek izmantota.

**Brīvā kārta (bye).** Kartītē tās rindai nav krāsas un rezultāts ir "- 1" (arī "- ½", "- 0"); punkti tiek ieskaitīti uzreiz pēc izlozes. Tā nekad nav “nākamā spēlējamā” partija, netiek skaitīta nospēlēto partiju statistikā, bet ieskaitās turnīra punktos. Kamēr nākamā kārta nav izlozēta, nākamās partijas kartē rāda “Brīva kārta, 1 punkts ieskaitīts”. Teksts atkarīgs no punktiem: 1 punkts — nepāra dalībnieku skaits; ½ — izlaista kārta ar pusi punkta; 0 — “Nav izlozēts” (punkti netiek ieskaitīti). Paziņojuma virsraksts brīvai kārtai ir “Brīva kārta”. 2026-11-28 bye netika atpazīts, tāpēc lietotne palika uz 5. kārtas arī pēc 6. kārtas.

Pretinieka FIDE numurs izlozes rindā parasti nav. Tas tiek lasīts no pretinieka kartītes lauka `Fide-ID`, ja rindā ir `snr`. Pēc tam `spielersuche` tiek izsaukta ar šo numuru. Rezultāts ir `OpponentGlance`: turnīru skaits, labākā vieta un trīs jaunākie turnīri. Gan pretinieka kartīte (`opp:<turnīrs>:<snr>`), gan meklēšana (`glance:<FIDE>`) tiek kešotas ar vēstures intervālu, lai katra atjaunošana tās neatsauktu no jauna; ieraksti tiek izmesti pēc 7 dienām. Nākamās partijas kartē pie pretinieka ir arī viņa punkti šajā turnīrā.

Iepriekšējās savstarpējās partijas netiek meklētas pretinieka profilā. Tās tiek saliktas no Valtera jau ielādētajām partijām pēc vārda.

## Ko UI dara lokāli

Partiju rindā rezultāta aplis ir 2.25rem; no `sm` platuma blakus ir vārds, bloks 8rem. Mobilajā rindā kreisā atkāpe ir noņemta, lai vārds sakrīt ar pirmo rezultāta lauciņu.

Kārtas sākuma datums nāk no izlozes lapas teikuma “Round N on YYYY/MM/DD at HH:MM” (`parseRoundDate`), laiks tiek pārrēķināts no Rīgas laika ar `rigaInstant`, un atskaite atjaunojas ik pēc 30 sekundēm. Galvenes josla Aktuālajā ir pārklājums zem galvenes (neietekmē lapas plūsmu), un to parāda `IntersectionObserver`, kad nākamās partijas karte vairs nav redzama. Galvenes sašaurināšanai ir histerēze (64 px / 8 px), lai augstuma maiņa neizraisītu svārstības. Teksts uz zaļajām kartēm izmanto `--color-on-pine`, kas abās tēmās paliek gaišs.

Pretinieku sarakstā tie, kas sastapti vairākas reizes, tiek apvienoti pēc salocīta vārda (`foldName`), nevis pēc FIDE numura, jo iesācējiem tā bieži nav. Gada un tempa filtrs pārrēķina pretiniekus ar `scopedDossier`, tāpēc “N×” skaita tikai nospēlētās partijas arī filtrētā skatā. Lokālās glabātuves piekļuve iet caur `safeStorage`, lai bloķēta glabātuve neapturētu lapu. Zirga poga izsauc lapas pārlādi, kas atgriež Aktuālo.

## Pārbaudes

`npm run check` palaiž parsera testus un runtime pārbaudi ar viltotu avotu. Pārlūka testi nelasa chess-results. Izvietošana ir `npm run deploy` no `main`.
