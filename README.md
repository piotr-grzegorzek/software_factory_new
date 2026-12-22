# Fabryka oprogramowania

Repozytorium, w którym zmiany w bibliotece do faktur (`src/`) przygotowują agenci AI, a zatwierdza człowiek.
Zgłoszenie dostaje opis, potem powstaje szkic PR z testem, potem recenzja. Ostatnie słowo zawsze należy do
Ciebie: agent nie może niczego scalić.

> Pliki dla agentów i dokumentacja w `docs/` są po angielsku. Ten plik jest dla ludzi.

## Co robisz Ty

| Kiedy                  | Co                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Masz pomysł            | Lokalnie `/spec <pomysł>`: rozmowa, słownik, ADR, a na końcu małe zgłoszenia                             |
| Widzisz błąd           | Zgłoszenie z dokładnym wejściem i wynikiem. Fabryka odtworzy go sama                                     |
| Codziennie             | PR-y z `review:passed`: przeczytaj, kliknij „Ready for review”, zatwierdź, scal. Potem `ready-for-human` |
| Fabryka zadała pytanie | Odpowiedz w komentarzu, zgłoszenie samo wróci do triażu. Agent nie widzi komentarzy obcych osób          |
| PR wymaga poprawek     | Napisz w recenzji, co jest źle, i dodaj etykietę `needs-rework`                                          |
| Trudny błąd            | Lokalnie `/diagnose <numer lub opis>`                                                                    |
| Coś jest nie tak       | [Runbook](docs/factory/runbook.md). Wyłącznik: zmienna `FACTORY_ENABLED` inna niż `true`                 |

## Jak to działa

```mermaid
flowchart LR
  I[Zgłoszenie<br/>needs-triage] --> T[Triaż]
  T -->|ready-for-agent| B[Puls<br/>limit pracy, bez modelu]
  T -->|needs-info, ready-for-human| H((Człowiek))
  H -->|odpowiedź| T
  B -->|agent:in-progress| M[Implementacja<br/>najpierw test]
  M -->|szkic PR| R[Recenzja]
  M -. utknęła .-> H
  R -->|review:passed| H
  R -->|needs-rework| W[Poprawki<br/>maks. 2 razy]
  W --> R
  W -. nie wyszło .-> H
  H -->|zatwierdza i scala| MAIN[(main)]
  MAIN -->|czerwone CI| D[CI doctor] --> I
```

Każde zadanie z modelem to dwa osobne joby. **Agent proponuje**: ma token tylko do odczytu, a jego wynik to
tekst i łatka. **Kod decyduje**: drugi job, bez modelu, sprawdza wynik według stałych reguł i dopiero on
komentuje, zmienia etykiety i wypycha gałąź. Agent nie może więc zmienić testów, które go pilnują, workflow
ani `package.json`, nawet jeśli ktoś go do tego namówi w treści zgłoszenia.

Oprócz tego: puls co 30 minut wznawia zgubione przebiegi, Dependabot aktualizuje zależności, raz w miesiącu
powstaje przegląd architektury, w piątek retro, w poniedziałek metryki.
Szczegóły: [zadania](docs/factory/tasks.md), [etykiety](docs/factory/labels.md),
[bezpieczeństwo i znane luki](docs/factory/security.md).

## Uruchomienie

Potrzebujesz Node 22.18 lub nowszego i `gh` zalogowanego jako administrator repozytorium.

```sh
npm ci
npm run check            # typy, lint, formatowanie, testy
npm run factory:doctor   # czy GitHub jest ustawiony tak, jak trzeba
```

Doktor kończy jedną linią: `Factory ready.` albo mówi, co poprawić. Kolejność wdrożenia krok po kroku:
[setup.md](docs/factory/setup.md).

## Skille

| Skill                                         | Kto uruchamia            | Po co                                              |
| --------------------------------------------- | ------------------------ | -------------------------------------------------- |
| `/spec`                                       | Ty                       | z pomysłu zgłoszenia, które agent potrafi zbudować |
| `/diagnose`                                   | Ty                       | przyczyna trudnego błędu, z dowodem                |
| `/factory-doctor`                             | Ty                       | czy środowisko i fabryka są gotowe                 |
| `/triage`, `/fix-issue`, `/review`, `/rework` | fabryka, lokalnie też Ty | droga zgłoszenia do gotowego PR                    |
| `/ci-doctor`, `/maintain`, `/retro`           | fabryka, lokalnie też Ty | diagnoza czerwonego CI, utrzymanie, wnioski        |

Uruchomione lokalnie, skille pytają, zanim cokolwiek opublikują.

## Gdzie co jest

```
src/, tests/          biblioteka i jej testy
scripts/factory/      silnik fabryki: reguły (policy.ts), publikacja (publish.ts), puls (tick.ts)
scripts/hooks/        szybkie ostrzeżenia dla agenta, zanim coś zepsuje
.github/workflows/    factory-task.yml (dwa joby) i po jednym pliku na zadanie
.claude/skills/       instrukcje zadań
docs/factory/         obsługa fabryki
AGENTS.md, GLOSSARY.md, CODING_STANDARDS.md, docs/adr/    wiedza, z której korzystają agenci
```
