# Chrome-tillägg

## Mediahämtaren

Laddar ner bilder och filmklipp från fliken du är på, i högsta upplösning som går att hitta.

### Installera
1. Ladda ner och packa upp mappen `mediahamtaren`. Låt den ligga kvar, Chrome läser tillägget därifrån.
2. Öppna `chrome://extensions` och slå på **Programmerarläge**.
3. Klicka på **Läs in okomprimerat tillägg** och välj mappen `mediahamtaren`.
4. Klicka på pusselbiten i Chrome och fäst Mediahämtaren.

### Använda
- **Klick på ikonen eller Alt+A:** finns en bild eller film laddas den ner direkt. Finns flera visas en lista med det du ser på skärmen först. Dominerar en bild visas den stor överst, och Enter laddar ner den.
- **Peka ut på sidan:** knapp i listan. Klicka på bilden direkt på webbsidan, håll Shift för att ta flera.
- **Alt+S:** laddar ner bilden eller filmen under muspekaren.

Filerna hamnar i Hämtade filer, i en undermapp per webbplats. Kortkommandon ändras på `chrome://extensions/shortcuts`.

### Begränsningar
- Film som strömmas i småbitar (HLS, DASH) stöds inte ännu. Kopieringsskyddad film går inte att ladda ner.
- Innehåll i inbäddade sidor från en annan webbplats syns inte. Öppna det i en egen flik.
- Tillägget läser en sida först när du aktiverar det. Bara konvertering av WebP/AVIF till JPG/PNG kräver tillstånd för alla webbplatser.

### Testa
```
node --test tests/*.test.js
node tests/e2e.js
```
