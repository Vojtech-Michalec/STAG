# STAG

Rozšíření do prohlížeče pro automatický zápis na zkouškový termín v IS/STAG portálu.
Vybereš předmět a termín, rozšíření počká na začátek zápisu a samo klikne na „Zapsat“.

## Podporované prohlížeče

Funguje ve všech prohlížečích postavených na Chromiu:

- Google Chrome
- Chromium
- Microsoft Edge
- Brave
- Opera / Opera GX
- Vivaldi

Nefunguje ve Firefoxu ani v Safari.

## Instalace

1. Stáhni repozitář: zelené tlačítko **Code**, pak **Download ZIP**. ZIP rozbal.
   Případně ho naklonuj: `git clone https://github.com/Vojtech-Michalec/STAG.git`
2. Otevři stránku s rozšířeními. Adresu napiš do adresního řádku:

   | Prohlížeč | Adresa |
   |---|---|
   | Chrome, Chromium | `chrome://extensions` |
   | Edge | `edge://extensions` |
   | Brave | `brave://extensions` |
   | Opera | `opera://extensions` |
   | Vivaldi | `vivaldi://extensions` |

3. Zapni **Režim pro vývojáře** (Developer mode). V Chromu je přepínač vpravo nahoře, v Edge vlevo dole.
4. Klikni na **Načíst rozbalené** (Load unpacked).
5. Vyber složku **`stag-extension`**. Musí to být ta, ve které je `manifest.json`, ne celá složka `STAG`.
6. Rozšíření „STAG Zápis na termín“ se objeví v seznamu.

Chrome při instalaci upozorní, že rozšíření „může číst data na všech webech“. Je to potřeba, aby fungovalo
na každém STAG portálu (ZČU, VFU, UHK, ...). Na ostatních stránkách hned skončí a nic nedělá.

Složku po instalaci nemaž ani nepřesouvej, prohlížeč z ní rozšíření načítá.

## Připnutí ikonky na lištu

Ať nemusíš pokaždé otevírat nabídku s dílkem puzzle:

- **Chrome, Chromium, Brave, Vivaldi:** klikni na ikonu puzzle vpravo od adresního řádku.
  U „STAG Zápis na termín“ klikni na **špendlík**. Ikonka zůstane na liště vedle adresního řádku.
- **Edge:** klikni na ikonu puzzle, u rozšíření klikni na **oko** („Zobrazit na panelu nástrojů“).
- **Opera:** klikni na ikonu kostky vpravo nahoře a u rozšíření klikni na **špendlík**.

Ikonku pak můžeš přetažením posunout na jiné místo lišty.

## Použití

1. Přihlas se do STAG portálu a otevři stránku **Zápis na termíny** (Moje studium, Zkoušky).
2. Klikni na ikonku rozšíření. Vpravo nahoře se otevře panel.
3. Vyber předmět a zaškrtni jeden nebo víc termínů. Když jich zaškrtneš víc, zkouší se v pořadí shora.
4. **Začátek zápisu** se vyplní sám podle „Start zápisu“ u termínu. Dá se upravit ručně.
5. Nastav, kolik sekund dřív začít, interval mezi požadavky a po jak dlouhé době to vzdát.
   Před ostrým zápisem si to můžeš vyzkoušet ve **zkušebním režimu**.
6. Klikni na **Spustit**. Panel ukazuje odpočet a log a úlohu jde kdykoli zastavit.

Nastavení se ukládá. Když stránku obnovíš nebo zavřeš a znovu otevřeš, úloha pokračuje.

## Kdy rozšíření funguje

- Na stránce **Zápis na termíny** v jakémkoli STAG portálu, česky i anglicky.
- Jen když je stránka **otevřená v čase zápisu**. Zápis běží přímo ve stránce,
  takže po zavření záložky se nic nestane.
- Záložka by měla být **v popředí**, nejlépe v samostatném okně, které není minimalizované.
  Prohlížeč záložky na pozadí zpomaluje a zápis by se mohl zpozdit.
- Počítač **nesmí usnout**. Zhasnutá obrazovka nevadí.
- Musíš být **přihlášený**. Rozšíření tě každé 4 minuty drží přihlášeného.
  Když tě portál přesto odhlásí, napíše to do logu a skončí.

Pokud ikonka ukazuje „!“, nejsi na stránce se zápisem, nebo stránka ještě nemá tabulku termínů.

## Aktualizace

Stáhni novou verzi do stejné složky, otevři stránku rozšíření a u „STAG Zápis na termín“ klikni na
šipku pro obnovení. Potom obnov stránku se zápisem (F5).

## Bez rozšíření

`kod.js` je původní skript, který jde vložit přímo do konzole (F12, záložka Konzole).
ID termínu a čas startu se v něm nastavují ručně.
