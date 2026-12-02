# Weekritme

Gratis webapp voor het huishoudboekje: ING-afschriften importeren, zelf uitgaven invoeren, weekritme, terugblik, vooruitzicht, meldingen en bespaartips. Werkt op Windows, Android en iPhone als app op het beginscherm.

## Wat zit erin

| Scherm | Wat het doet |
|---|---|
| Week | Uitgaven per dag (weekend in geel) met jullie daggemiddelde, potjes met "nog te besteden", posten van deze week, meldingen |
| Lijst | Alle boekingen per maand, zoeken, en "Nog indelen": één keer een categorie per naam kiezen, dan gaat het vanzelf |
| Vooruit | Verwacht saldo voor 3, 6 of 12 maanden, met vaste lasten, weekgemiddelden, onvoorzien, sparen, seizoenspieken en jaarkosten. Ook de spaardoelen |
| Terugblik | In en uit per maand, weekritme van het laatste halfjaar, de laatste maand tegen het gemiddelde per categorie |
| Meer | Import, meldingen en bespaartips, potjes, spaardoelen, jaarkosten, maandoverzicht voor Claude (zonder namen), samen gebruiken, namen, back-up |

Met de **+**-knop voer je zelf iets in, met categorie, post (later aan te vullen), wie en of het contant was. Komt dezelfde uitgave later via de ING-import binnen, dan koppelt de app die twee aan elkaar en telt hij hem maar één keer.

## Import

ING-CSV met komma of puntkomma, met of zonder de kolommen Rekening en Tegenrekening. Bij pinbetalingen gebruikt de app de echte datum en tijd uit de mededelingen. Afrondingssparen telt als sparen. Een bestand twee keer inlezen geeft geen dubbele boekingen.

## Samen live gebruiken (Firebase)

De synchronisatie is een aparte laag (`js/sync-firebase.js`). Zolang `js/firebase-config.js` leeg is, werkt de app alleen lokaal.

Alles wordt op het apparaat versleuteld (AES-256-GCM, sleutel uit het gezinswachtwoord via PBKDF2). Firebase bewaart alleen onleesbare gegevens. De toegangsregels staan in `firestore.rules`.

Eenmalig instellen (gratis Spark-pakket, geen creditcard):
1. Ga naar console.firebase.google.com en maak een project aan, bijvoorbeeld "weekritme". Google Analytics mag uit.
2. Build › Firestore Database › Database maken, locatie `eur3 (europe-west)`, productiemodus.
3. Build › Authentication › Aan de slag › Google als aanmeldmethode aanzetten.
4. Projectinstellingen › Jouw apps › Web-app (</>) toevoegen. Kopieer het `firebaseConfig`-blokje naar `js/firebase-config.js`.
5. Firestore › Regels: plak de inhoud van `firestore.rules` en publiceer.
6. Authentication › Instellingen › Geautoriseerde domeinen: voeg het adres toe waar de app staat.

Daarna in de app: Meer › Samen gebruiken › Doorgaan met Google › gezinswachtwoord kiezen. De partner kiest "Aansluiten" met de uitnodigingscode en hetzelfde wachtwoord.

Let op: pushmeldingen terwijl de app dicht is vragen een betaald Firebase-pakket. Meldingen verschijnen bij het openen.

## Testen

```
npm test
```

De tests gebruiken alleen verzonnen voorbeelddata (`js/sample.js`).

## Lokaal bekijken

```
python3 -m http.server 8000
```

Open daarna http://localhost:8000.
