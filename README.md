# Calendar-Coord

Calendar-Coord hilft dir, freie Zeiten zu teilen, Vorschläge einzusammeln und einen Termin festzulegen. Gäste öffnen einfach den Einladungslink und markieren, wann sie können.

- **Master-Kalender im 15-Minuten-Raster.** Grün steht für frei, Gelb für Puffer und Rot für nicht verfügbar.
- **Private 1:1- und gemeinsame Gruppenlinks.** In der Gruppe sehen Teilnehmende die Vorschläge der anderen und finden leichter Überschneidungen.
- **Link-Editor mit Live-Vorschau.** Begrenze Datumsbereich und Tagesstunden und überschreibe einzelne Zeitfenster für den jeweiligen Link.
- **Vom Vorschlag zur Zusage.** Der Gastgeber bestätigt den Termin und kann eine Nachricht mitschicken. Google Kalender lässt sich optional anbinden.
- **Für KI-Agenten lesbar.** Terminlinks enthalten eine strukturierte Zusammenfassung. Ein separat freigebbarer Feed bleibt auch verfügbar, wenn das Host-Dashboard geschlossen ist.
- **Als PWA installierbar.** Öffne Calendar-Coord direkt vom Startbildschirm oder Desktop.

## Sicherheit & Datenschutz für Gäste

Ein Vorname oder Pseudonym genügt. Die App fragt Gäste weder nach einer E-Mail-Adresse noch nach einer Telefonnummer. Ein Vorschlag enthält den gewählten Namen, die Farbe, die optionale Notiz und die markierten Zeitfenster. Im Browser wird eine zufällige Antwort-ID gespeichert, damit sich der eigene Eintrag wieder öffnen lässt. Die App enthält kein Analytics- oder Werbe-Tracking.

Die Firestore-Regeln schützen den Master-Kalender und verhindern, dass Gäste Antworten privater 1:1-Links auflisten. In der Gastansicht erscheint nur der eigene Eintrag. Einzelne Antworten sind bei einem aktiven Link über ihre zufällige Antwort-ID direkt abrufbar. Behandle diese ID deshalb vertraulich. Ein optionaler Zugangscode steuert den Einstieg in der Oberfläche.

Unter `/publicBusy` stehen pro Tag nur belegte Viertelstunden. Titel, Namen und Notizen erscheinen dort nicht.

## Selbst hosten in 5 Minuten (kostenlos im Firebase Spark-Plan)

Du brauchst Node.js, npm und ein Google-Konto für den Gastgeber. Hosting, Firestore und Google-Anmeldung lassen sich innerhalb der kostenlosen Kontingente betreiben. [Firebase-Tarife](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)

1. **Abhängigkeiten installieren.** Führe im geklonten Repository `npm install` aus.
2. **Firebase-Projekt einrichten.** Erstelle ein Projekt in der Firebase Console, registriere eine Web-App und lege die Standard-Firestore-Datenbank im Produktionsmodus an. Aktiviere unter **Authentication → Sign-in method** den Anbieter **Google**. Ergänze für lokale Anmeldetests bei Bedarf `localhost` unter den autorisierten Domains. [Firebase Authentication](https://firebase.google.com/docs/auth/configure-providers-cli)
3. **Umgebung konfigurieren.** Kopiere `.env.example` nach `.env.local` und übertrage die Firebase-Web-App-Konfiguration in die entsprechenden `VITE_FIREBASE_*`-Variablen. Setze `VITE_ALLOWED_HOST_EMAIL` auf deine Google-Adresse. Optional blendet `VITE_GITHUB_REPO_URL` den Quellcode-Link auf der Gastseite ein. Für die optionale Kalendersynchronisierung aktiviere die Google Calendar API und setze `VITE_GOOGLE_OAUTH_CLIENT_ID` auf die Client-ID einer OAuth-Webanwendung mit den passenden autorisierten JavaScript-Ursprüngen.
4. **Regeln und Hosting auf dein Projekt einstellen.** Erzeuge deine lokale `firestore.rules` aus `firestore.rules.template` und `VITE_ALLOWED_HOST_EMAIL` mit `npm run rules:build` (die erzeugte `firestore.rules` bleibt dank `.gitignore` lokal und landet nie im Git-Verlauf). Die Umgebungsvariable steuert die Anmeldung im Frontend, die Firestore-Regel prüft den Zugriff serverseitig. Ersetze in `firebase.json` das vorhandene Hosting-Array durch die folgende Konfiguration, damit Firebase die Standard-Site deines Projekts nutzt. Behalte den vorhandenen `firestore`-Abschnitt bei. [Firebase Hosting](https://firebase.google.com/docs/hosting/default-site) · [Firestore-Regeln](https://firebase.google.com/docs/firestore/security/get-started)

   ```json
   "hosting": {
     "public": "dist",
     "rewrites": [{ "source": "**", "destination": "/index.html" }]
   }
   ```

5. **Bauen und deployen.** Ersetze `DEINE_PROJEKT_ID` durch die ID aus der Firebase Console. Damit wählst du dein eigenes Projekt explizit aus. [Firebase CLI](https://firebase.google.com/docs/cli)

   ```sh
   npm install -g firebase-tools
   firebase login
   npm run build
   firebase deploy --project DEINE_PROJEKT_ID
   ```

   Öffne danach die Hosting-URL aus der CLI-Ausgabe und melde dich mit der hinterlegten Google-Adresse an.

## Technik

React 19, TypeScript, Vite und Tailwind CSS v4 im Frontend. Firebase Auth übernimmt die Anmeldung, Cloud Firestore speichert Verfügbarkeiten und Vorschläge in Echtzeit, Firebase Hosting liefert die PWA aus.

Für die lokale Entwicklung startet `npm run dev` den Vite-Server. `npm run lint` prüft die TypeScript-Typen und `npm run build` erzeugt den Produktionsbuild in `dist/`.
