# Weather Dashboard

Projekt zaliczeniowy (WSB): bezserwerowy dashboard pogodowy na AWS.

**🌐 Aplikacja: https://dqcotuzsvdnlg.cloudfront.net**

## Status realizacji

| Etap | Zakres | Status |
|------|--------|--------|
| **1. Infra** | `template.yaml` (AWS SAM), budżet, SSM, konfiguracja wdrożenia | ✅ Wdrożone (stack `weather-dashboard`, eu-central-1) |
| **2. Backend** | Lambdy `weather` i `favorites` (Python 3.12), testy | ✅ Wdrożone, 55/55 testów, test end-to-end OK |
| **3. Frontend** | HTML/CSS/JS w S3 + CloudFront | ✅ Wdrożone na CloudFront |

> Ostatnia aktualizacja: 2026-12-05 (po wdrożeniu)

---

## Plan realizacji

### Etap 1: Infra

- [x] Struktura repozytorium (`template.yaml`, `samconfig.toml`, `backend/`, `frontend/`, `.gitignore`)
- [x] DynamoDB `WeatherCacheTable`: klucz `cacheKey`, TTL na atrybucie `expiresAt`, on-demand
- [x] DynamoDB `FavoritesTable`: klucz `clientId` + `city`, on-demand, `Retain`
- [x] HTTP API: trasy `GET /weather`, `GET/POST /favorites`, `DELETE /favorites/{city}`, CORS, throttling (10 req/s, burst 20), access logi
- [x] Lambdy `WeatherFunction` i `FavoritesFunction` (Python 3.12, arm64) z uprawnieniami least-privilege
- [x] Uprawnienie do odczytu tylko jednego parametru SSM z kluczem OWM
- [x] S3 (prywatny, szyfrowany, wersjonowany) + CloudFront z OAC, HTTPS, nagłówki bezpieczeństwa
- [x] Grupy logów CloudWatch z retencją 14 dni
- [x] Przełącznik `AppEnabled` (wyłącza CloudFront i blokuje API bez utraty adresu ani danych), patrz sekcja 10
- [x] AWS Budget: alerty e-mail przy faktycznym koszcie 1 / 5 / 10 USD oraz prognozie > 10 USD
- [x] Walidacja szablonu: `cfn-lint` 1.61.0 i `sam validate --lint` bez błędów
- [x] Instalacja AWS SAM CLI 1.174.1 i logowanie do AWS
- [x] `sam build` przechodzi
- [x] Policy IAM dla grupy `projekt`, żeby zespół mógł deployować (`infra/iam/team-sam-deploy-policy.json`)
- [x] Policy `WeatherDashboardSamDeploy` podpięta do grupy `projekt` i zweryfikowana symulatorem IAM
- [x] Parametr SSM z kluczem OpenWeatherMap
- [x] Pierwszy `sam deploy`
- [x] Weryfikacja: outputy stacka, CORS tylko dla CloudFront, HTTP → HTTPS

### Etap 2: Backend

- [x] `weather`: walidacja `city`, cache-aside w DynamoDB (10 min), klucz z SSM trzymany w pamięci kontenera Lambdy
- [x] `weather`: wywołania OWM `/data/2.5/weather` + `/data/2.5/forecast` (po ID miasta), uproszczony JSON (F2, F3, F4)
- [x] `weather`: mapowanie błędów: 404 nieznane miasto, 429 limit API, 502/504 błąd/timeout OWM (F5)
- [x] `favorites`: lista, dodawanie, usuwanie miast dla nagłówka `X-Client-Id`, walidacja wejścia, limit 20 miast
- [x] Logowanie strukturalne (JSON) do CloudWatch
- [x] `weather`: `GET /cities?q=`: podpowiedzi miast z Open-Meteo Geocoding API (wyszukiwanie po fragmencie nazwy, nazwy i regiony po polsku), cache 24 h
- [x] `weather`: pogoda po współrzędnych (`?lat=&lon=`), jednoznaczna dla miast o tej samej nazwie
- [x] `favorites`: ulubione zapamiętują współrzędne, usuwanie po `id`
- [x] Testy jednostkowe: pytest + moto (DynamoDB, SSM), OWM mockowane (53 testy)
- [x] Test end-to-end na wdrożonym API z prawdziwym kluczem OWM
- [x] Pomiar czasów odpowiedzi (N1): z cache ok. 0,14 s, bez cache ok. 0,25 s (pełny czas z klienta w Polsce, z TLS), wymaganie spełnione

### Etap 3: Frontend

- [x] Wyszukiwarka miasta z podpowiedziami w trakcie pisania (miasta z całego świata, flaga i nazwa kraju po polsku, obsługa klawiatury) + karta bieżącej pogody (F1, F2)
- [x] Prognoza 5-dniowa (F3) i godzinowa na cały dzień (F4), czas w strefie Europe/Warsaw
- [x] Pulpit ulubionych miast: `GET /favorites` → karta z pogodą dla każdego miasta, dodawanie i usuwanie (F6)
- [x] Komunikaty błędów: nieznane miasto, brak połączenia (offline / timeout 10 s), limit API (F5)
- [x] Bezpieczeństwo: dane wstawiane wyłącznie przez `textContent`, nagłówek CSP
- [x] Motyw jasny / ciemny: automatycznie wg systemu albo ręcznie (przełącznik Auto / Jasny / Ciemny, zapamiętywany w `localStorage`, bez mignięcia przy ładowaniu: `theme-init.js`)
- [x] Brak pustych danych: animowana ikona ładowania i szkielety (skeleton) zamiast pustych pól; przy zmianie miasta stare dane zostają do czasu przyjścia nowych
- [x] Animacje: ikony pogody (SVG), tło nieba zależne od pogody i pory dnia (słońce, gwiazdy, chmury, deszcz, burza, śnieg, mgła), płynne przewijanie, wjazd sekcji przy przewijaniu, rysowany wykres temperatury
- [x] Działa bez akceleracji GPU: animowane są tylko `transform` / `opacity` (bez `blur` i `backdrop-filter`), mniej cząsteczek na słabym sprzęcie lub przy niskim FPS (tryb lite), pauza animacji na ukrytej karcie
- [x] Przełącznik animacji Auto / Wł. / Wył. (Auto respektuje systemowe „ogranicz ruch”), responsywność, obsługa klawiatury
- [x] Domyślne miasto przy pierwszej wizycie: Warszawa (zmiana: `defaultPlace` w `config.js`); przy kolejnych wizytach ostatnio oglądane miasto
- [x] `config.js` z adresem API generowany z outputów stacka (`scripts/deploy-frontend.sh`)
- [x] Skrypt wdrożenia: `aws s3 sync` + invalidacja CloudFront
- [x] Lokalny mock API (`scripts/mock_api.py`) do pracy bez AWS
- [x] Test na wdrożonym środowisku (CloudFront + prawdziwe API)

---

## 1. Architektura

Aplikacja jest bezserwerowa i działa na AWS w regionie **eu-central-1 (Frankfurt)**. Składa się z czterech elementów:

| Element | Usługi |
|---------|--------|
| **Frontend** | HTML, CSS i JavaScript w Amazon S3, dostępne przez Amazon CloudFront (HTTPS) |
| **API** | Amazon API Gateway (HTTP API) i dwie funkcje AWS Lambda w Pythonie 3.12: `weather` oraz `favorites` |
| **Baza danych** | Amazon DynamoDB, dwie tabele: `WeatherCache` (odpowiedzi z API, wygasają po 10 minutach) oraz `Favorites` (ulubione miasta) |
| **Konfiguracja i logi** | Klucz OpenWeatherMap w AWS Systems Manager Parameter Store (SecureString), logi w Amazon CloudWatch |

```
Przeglądarka ──HTTPS──> CloudFront ──OAC──> S3 (statyczny frontend)
     │
     └──HTTPS──> API Gateway (HTTP API)
                    ├── GET  /weather?city=        ──> Lambda weather ──> DynamoDB WeatherCache
                    │                                                 ├─> SSM (klucz OWM)
                    │                                                 └─> OpenWeatherMap
                    └── GET/POST/DELETE /favorites ──> Lambda favorites ──> DynamoDB Favorites
```

Całą infrastrukturę opisuje jeden plik `template.yaml` (AWS SAM). Wdraża się ją poleceniem `sam deploy`. Skonfigurowany jest budżet AWS z alertami e-mail przy 1, 5 i 10 USD miesięcznie (alerty tylko powiadamiają, niczego nie wyłączają).

## 2. Wymagania

### Funkcjonalne

- **F1**: wyszukiwanie pogody po nazwie miasta, z podpowiedziami w trakcie pisania (miasta z całego świata).
- **F2**: karta bieżącej pogody: temperatura, temperatura odczuwalna, wilgotność, ciśnienie, wiatr, opis.
- **F3**: prognoza na 5 dni.
- **F4**: prognoza godzinowa na cały dzień.
- **F5**: czytelne komunikaty o błędach: nieznane miasto, brak połączenia, przekroczony limit API.
- **F6**: pulpit ulubionych miast (dodawanie, usuwanie, podgląd pogody dla każdego). *Dopisane: wynika z opisu działania i funkcji `favorites`.*

### Niefunkcjonalne

- **N1**: odpowiedź API do 300 ms z cache i do 2 s bez cache (wartości orientacyjne, do sprawdzenia w testach).
- **N2**: HTTPS, klucz API wyłącznie w SSM, walidacja danych wejściowych.
- **N3**: koszt poniżej 5 USD miesięcznie.
- **N4**: infrastruktura jako kod (SAM), kod w repozytorium Git.

## 3. Kosztorys (USD / miesiąc)

| Usługa | Scenariusz demo (ok. 3 tys. żądań/mies.) | Scenariusz większy (300 tys. żądań/mies.) |
|--------|------------------------------------------|-------------------------------------------|
| AWS Lambda | 0 (Free Tier) | 0 (Free Tier) |
| API Gateway | ok. 0 | ok. 0,30 |
| DynamoDB | ok. 0 | ok. 0,50 |
| S3 | ok. 0 | poniżej 0,10 |
| CloudFront | 0 (Free Tier) | 0 (Free Tier) |
| CloudWatch Logs | poniżej 0,10 | ok. 0,50 |
| SSM Parameter Store | 0 | 0 |
| **Razem** | **ok. 0 USD** | **ok. 1,4 USD** |

Nie ma kosztów jednorazowych. Plan OpenWeatherMap jest darmowy i nie planujemy płatnych wywołań.

## 4. Założenia

- Platforma: AWS, region `eu-central-1`. Czas wyświetlany w strefie `Europe/Warsaw`.
- Zespół: 3 osoby, realizacja w ramach zajęć.
- Technologie: Python 3.12 (Lambda), HTML, CSS i JavaScript bez frameworka, AWS SAM do wdrożenia, GitHub jako repozytorium.
- Dane pogodowe: OpenWeatherMap (plan darmowy). Wyszukiwarka miast: Open-Meteo Geocoding (darmowe, bez klucza).
- Ruch: demonstracyjny, kilkadziesiąt zapytań dziennie.

## 5. Opis działania

1. Użytkownik wpisuje nazwę miasta. Frontend wywołuje `GET /weather?city=...`.
2. Lambda `weather` sprawdza w `WeatherCache`, czy jest świeża odpowiedź (młodsza niż 10 minut). Jeśli tak, zwraca ją od razu.
3. Jeśli nie, Lambda pobiera klucz z SSM, odpytuje OpenWeatherMap, zapisuje wynik w cache i zwraca uproszczony JSON.
4. Frontend pokazuje kartę pogody.
5. Pulpit pobiera `GET /favorites` i dla każdego miasta wykonuje kroki 1–4.
6. Przy błędzie (nieznane miasto, limit API) Lambda zwraca kod i opis błędu, a frontend pokazuje komunikat. Błędy trafiają do logów CloudWatch.

---

## 6. Decyzje techniczne i doprecyzowania

| # | Temat | Decyzja |
|---|-------|---------|
| D1 | Druga tabela DynamoDB | Oryginalny opis wspominał o dwóch tabelach, ale wymieniał tylko `WeatherCache`. Druga to `Favorites`, potrzebna funkcji `favorites`. |
| D2 | Identyfikacja użytkownika dla ulubionych | Projekt nie przewiduje logowania. Frontend generuje anonimowy `clientId` (UUID w `localStorage`) i wysyła go w nagłówku `X-Client-Id`. Ulubione są przypisane do przeglądarki. |
| D3 | Prognoza godzinowa (F4) | Darmowy plan OWM udostępnia prognozę w krokach **co 3 godziny** (`/data/2.5/forecast`, 5 dni). Prognoza „godzinowa na cały dzień” to 8 punktów po 3 h. Prawdziwie godzinowe dane wymagają płatnego One Call 3.0. |
| D4 | Wygasanie cache | DynamoDB TTL usuwa wpisy z opóźnieniem (nawet do 48 h), więc Lambda sama porównuje `expiresAt` z bieżącym czasem. TTL służy tylko do sprzątania. |
| D5 | Klucz OWM | Parametr SSM `SecureString` tworzony ręcznie, bo CloudFormation nie tworzy SecureString. Lambda czyta go w runtime, a klucz nie trafia do zmiennych środowiskowych. |
| D6 | Ochrona budżetu i limitu OWM | Throttling HTTP API: 10 req/s, burst 20. Darmowy OWM pozwala na 60 wywołań/min, a cache dodatkowo ogranicza liczbę wywołań. |
| D7 | CORS | API akceptuje tylko domenę CloudFront oraz `http://localhost:8080` (dev, parametr `DevAllowedOrigin`). |
| D8 | Lambda arm64 | Graviton: tańszy o ok. 20% przy identycznym kodzie w Pythonie. |
| D9 | Uprawnienia zespołu | Grupa `projekt` ma `PowerUserAccess`, który nie obejmuje IAM, a `sam deploy` tworzy role dla Lambd. Dodatkowa policy pozwala zarządzać tylko rolami `weather-dashboard-*` i przekazywać je wyłącznie do Lambdy. |
| D11 | Podpowiedzi i jednoznaczność miast | Wiele miast ma tę samą nazwę (Springfield, Waszyngton). Podpowiedzi pochodzą z **Open-Meteo Geocoding API** (darmowe do użytku niekomercyjnego, bez klucza, dane GeoNames CC BY 4.0). Geocoding OWM szuka tylko pełnych nazw (`Katow` → „Kąty”), więc nie nadaje się do autouzupełniania. Zapytanie leci od 3 znaków, po 300 ms przerwy w pisaniu, a wyniki są w cache 24 h. Po wybraniu podpowiedzi pogodę z OWM pobieramy po współrzędnych (zaokrąglonych do 0,01°). Enter bez wyboru bierze pierwsze trafienie. |
| D12 | Ryzyko uprawnień zespołu | Policy D9 pozwala tworzyć role `weather-dashboard-*` z dowolną treścią, więc członek grupy `projekt` mógłby teoretycznie nadać sobie szersze uprawnienia (np. przez Lambdę z rozbudowaną rolą). Przy zaufanym, 3-osobowym zespole na czas zajęć ryzyko jest akceptowalne. Pełna blokada wymagałaby *permissions boundary* dla ról stacka. |
| D13 | Wyłączanie aplikacji poza testami | Parametr `AppEnabled` zamiast `sam delete`. Wyłączona dystrybucja CloudFront zachowuje domenę, a usunięta nie. API blokowane limitem 0 (`429`) na poziomie API Gateway, więc nic nie dociera do Lambdy ani OWM. Koszt bezczynnego stacka i tak jest bliski $0, więc chodzi o bezpieczeństwo i limit OWM, nie o oszczędności. |
| D10 | Strefa czasowa | Wszystkie czasy w odpowiedzi API są w ISO 8601 ze strefą `Europe/Warsaw`. Paczka `tzdata` jest dołączona do Lambdy, żeby nie zależeć od plików strefowych w systemie. |

## 7. Struktura repozytorium

```
.
├── template.yaml                 # cała infrastruktura (AWS SAM)
├── samconfig.toml                # konfiguracja sam build / deploy (bez danych prywatnych)
├── infra/iam/
│   └── team-sam-deploy-policy.json   # uprawnienia IAM dla grupy `projekt` (D9)
├── backend/
│   ├── weather/app.py            # Lambda GET /weather
│   ├── weather/requirements.txt  # tzdata
│   └── favorites/app.py          # Lambda /favorites
├── tests/                        # pytest + moto
├── requirements-dev.txt          # zależności do testów lokalnych
├── scripts/
│   ├── mock_api.py               # lokalny mock API (port 8081)
│   └── deploy-frontend.sh        # config.js + s3 sync + invalidacja CloudFront
└── frontend/
    ├── index.html
    ├── styles.css
    ├── theme-init.js             # motyw i tryb animacji ustawiane przed renderem
    ├── icons.js                  # animowane ikony pogody (SVG) i tło nieba
    ├── app.js
    └── config.example.js         # wzór; config.js jest generowany (gitignore)
```

## 8. API

Bazowy URL: output `ApiUrl` stacka. Wszystkie błędy mają format `{"error": "<kod>", "message": "<komunikat po polsku>"}`.

### `GET /cities?q=<początek nazwy>`

Podpowiedzi do 5 miast (źródło: Open-Meteo, D11). Poniżej 3 znaków zwraca pustą listę bez zapytania do Open-Meteo.

```json
{"cities": [{"name": "Waszyngton", "state": "Dystrykt Kolumbii", "country": "US",
             "population": 689545, "lat": 38.9, "lon": -77.04}]}
```

`name` i `state` są po polsku, jeśli GeoNames zna polską nazwę. `country` to kod ISO-3166.

### `GET /weather?lat=<..>&lon=<..>` (zalecane) lub `GET /weather?city=<miasto>`

`lat`/`lon` są zaokrąglane do 2 miejsc i to one stanowią klucz cache. `city`: litery, spacje, `-`, `'`, `.`, maks. 85 znaków, opcjonalnie kod kraju, np. `London,GB`; wtedy OWM bierze pierwsze trafienie. Nagłówek odpowiedzi `X-Cache: HIT|MISS`.

```json
{
  "city":    {"id": 3094802, "name": "Kraków", "country": "PL", "lat": 50.06, "lon": 19.94},
  "current": {"time": "2026-12-05T12:00:00+01:00", "temp": 1.2, "feelsLike": -2.5, "humidity": 80,
              "pressure": 1012, "windSpeed": 3.6, "windDeg": 240,
              "description": "zachmurzenie umiarkowane", "icon": "03d"},
  "hourly":  [{"time": "...", "temp": 1.0, "feelsLike": -1.0, "pop": 25, "windSpeed": 2.0,
               "description": "...", "icon": "01d"}],
  "daily":   [{"date": "2026-12-05", "tempMin": -0.5, "tempMax": 3.5, "pop": 25,
               "description": "...", "icon": "01d"}],
  "timezone": "Europe/Warsaw", "fetchedAt": "...", "cached": false
}
```

`hourly`: 8 punktów co 3 h (D3). `daily`: do 5 dni, ikona z godziny najbliższej 12:00. `pop`: prawdopodobieństwo opadów w %. Ikony: `https://openweathermap.org/img/wn/<icon>@2x.png`.

| Kod | `error` | Kiedy |
|-----|---------|-------|
| 400 | `missing_city`, `invalid_city`, `invalid_coords` | brak lub niepoprawna nazwa / współrzędne |
| 404 | `city_not_found` | OWM nie zna miasta |
| 429 | `rate_limited` | limit OWM (lub throttling API Gateway) |
| 500 | `config_error`, `internal_error` | zły klucz OWM / błąd w kodzie |
| 502 | `upstream_error` | błąd po stronie OWM |
| 504 | `upstream_timeout` | OWM nie odpowiada (timeout 4 s) |

### `/favorites` (wymagany nagłówek `X-Client-Id: <UUID>`)

| Metoda | Ścieżka | Body | Odpowiedź |
|--------|---------|------|-----------|
| GET | `/favorites` | – | `200 {"favorites": [{"id": "@38.90,-77.04", "city": "Waszyngton, Stany Zjednoczone", "lat": 38.9, "lon": -77.04, "addedAt": 1764936000}]}` |
| POST | `/favorites` | `{"city": "Waszyngton, Stany Zjednoczone", "lat": 38.9, "lon": -77.04}` | `201 {"id", "city", "created": true}` lub `200 … "created": false` (już jest) |
| DELETE | `/favorites/{id}` | – | `204` (`id` z listy, zakodowane w URL) |

`lat`/`lon` są opcjonalne. Bez nich `id` to znormalizowana nazwa, a `city` podlega regułom jak w `/weather`. Z nimi `id` = `@lat,lon`, a `city` to dowolna etykieta do 120 znaków.

Błędy: `400 invalid_client_id / invalid_json / missing_city / invalid_city / invalid_coords / invalid_id`, `409 too_many_favorites` (limit 20), `413 body_too_large`.

## 9. Testy

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt     # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m pytest -q
```

### Frontend lokalnie (bez AWS)

```bash
cp frontend/config.example.js frontend/config.js      # apiUrl: http://localhost:8081
.venv/Scripts/python scripts/mock_api.py              # terminal 1: mock API
cd frontend && python -m http.server 8080             # terminal 2: http://localhost:8080
```

Mock ma dwa tryby:

- **OFFLINE** (domyślny): podpowiedzi z wbudowanej listy 100 miast (ok. 60 polskich i ok. 40 ze świata, m.in. Waszyngton, Springfield ×3), pogoda jest **zmyślona**. Miasta spoza listy nie zostaną znalezione. To ograniczenie mocka, nie aplikacji. `Nibylandia` zwraca 404, a `Limit` zwraca 429.
- **ONLINE**: z kluczem OWM w zmiennej środowiskowej mock przepuszcza `/cities` i `/weather` przez prawdziwy kod Lambdy do OpenWeatherMap. Działa wtedy cały świat i prawdziwa pogoda (bez AWS, bez cache):

  ```bash
  OWM_API_KEY=<klucz> .venv/Scripts/python scripts/mock_api.py
  ```

  Klucza nie zapisuj w żadnym pliku w repo. Pozwala to sprawdzić komunikaty błędów (F5). Żeby pracować lokalnie na prawdziwym API, wpisz w `config.js` wartość `ApiUrl` ze stacka (CORS dopuszcza `localhost:8080`).

> 💡 **Git Bash na Windows** przerabia argumenty zaczynające się od `/` na ścieżki Windows, więc `--name /weather-dashboard/owm-api-key` zamienia się w `C:/Program Files/Git/weather-dashboard/...` i AWS CLI zwraca `ParameterNotFound`. Przed poleceniami `aws ssm` wpisz `export MSYS_NO_PATHCONV=1` albo użyj PowerShell.
>
> 💡 **Nowy klucz OWM** aktywuje się z opóźnieniem (od kilku minut do 2 h). Do tego czasu API zwraca `401`, a nasze API odpowiada `500 config_error`.

> 💡 Repo w folderze OneDrive potrafi blokować pliki w `.aws-sam/`. Jeśli `sam build` zgłasza „Odmowa dostępu”, usuń katalog `.aws-sam` i uruchom build ponownie.

## 10. Wdrożenie

> ✅ Wdrożone 2026-12-05. Outputy: `ApiUrl` = `https://be32xj5kvd.execute-api.eu-central-1.amazonaws.com`, `FrontendUrl` = `https://dqcotuzsvdnlg.cloudfront.net`.
>
> Aktualizacja po zmianach w kodzie: `sam build && sam deploy --parameter-overrides BudgetAlertEmail=<mail>`, a dla frontendu `bash scripts/deploy-frontend.sh`.
>
> Usunięcie: `sam delete`. Tabela `Favorites` i bucket frontendu mają `Retain`, więc zostają i trzeba je usunąć ręcznie.

Wymagania: AWS CLI v2, AWS SAM CLI, Python 3.12, konto OpenWeatherMap.

```bash
# 1. Logowanie do AWS
aws login            # lub: aws configure sso

# 1a. (jednorazowo, admin) uprawnienia IAM dla grupy projekt - patrz D9
sed "s/ACCOUNT_ID/$(aws sts get-caller-identity --query Account --output text)/g" \
  infra/iam/team-sam-deploy-policy.json > /tmp/policy.json
aws iam put-group-policy --group-name projekt --policy-name WeatherDashboardSamDeploy \
  --policy-document file:///tmp/policy.json

# 2. Klucz OpenWeatherMap w SSM (jednorazowo)
aws ssm put-parameter --region eu-central-1 \
  --name /weather-dashboard/owm-api-key --type SecureString --value "<KLUCZ_OWM>"

# 3. Walidacja, build i deploy
sam validate --lint
sam build
sam deploy --parameter-overrides BudgetAlertEmail=<twoj@mail>

# 4. Frontend (Git Bash / Linux / macOS)
bash scripts/deploy-frontend.sh
```

Outputy stacka: `ApiUrl`, `FrontendUrl`, `FrontendBucketName`, `DistributionId`.

### Włączanie i wyłączanie aplikacji (`AppEnabled`)

Poza testami, poprawkami i prezentacją aplikację warto wyłączyć. Robi to jeden parametr stacka:

```bash
# wyłącz (np. po skończonych testach)
sam deploy --parameter-overrides BudgetAlertEmail=<mail> AppEnabled=false

# włącz (np. przed prezentacją, z zapasem ok. 10-15 min)
sam deploy --parameter-overrides BudgetAlertEmail=<mail> AppEnabled=true
```

| | `AppEnabled=true` (domyślnie) | `AppEnabled=false` |
|---|---|---|
| Strona (CloudFront) | działa | dystrybucja wyłączona, strona nie odpowiada |
| Adres `https://dqcotuzsvdnlg.cloudfront.net` | – | **zostaje ten sam** po ponownym włączeniu |
| API | limit 10 req/s (burst 20) | limit 0: każde zapytanie dostaje `429`, Lambda i OWM nie są wywoływane |
| Dane (ulubione, cache), klucz w SSM, logi | bez zmian | bez zmian |
| Koszt | ok. $0 przy ruchu demo | $0 |

Dlaczego wyłączamy też API, a nie tylko CloudFront: adres API jest publiczny (widać go w `config.js`), więc samo wyłączenie strony nie blokuje zapytań do API ani zużywania limitu OWM.

> ⚠️ **Uwaga dla zespołu:** `sam deploy` bez `AppEnabled=...` ustawia wartość domyślną `true`, czyli **włącza aplikację**. Przy deployu poprawek w okresie, gdy aplikacja ma być wyłączona, dopisuj `AppEnabled=false`.
>
> Zmiana w CloudFront propaguje się kilka minut (status dystrybucji `Deploying` → `Deployed`). Stan sprawdzisz poleceniem:
> `aws cloudfront get-distribution --id E1JO4JTWLBA3AO --query "Distribution.[Status,DistributionConfig.Enabled]"`

**Nie używaj `sam delete` do „pauzowania”.** Po ponownym deployu CloudFront nada **nowy adres**, a stary link (np. podany prowadzącemu) przestanie działać.
