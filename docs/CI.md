# Running in CI

Every recipe does the same three things: get `bloodtest` (the Docker image, the GitHub Action, or `install.sh`), run `bloodtest run` with `--junit` and `--html`, and hand the two files to the CI system. The exit code is 0 when every test passed, 1 when one failed and 2 when the suite could not run.

```bash
bloodtest run tests --retries 2 --junit report/junit.xml --html report/report.html
```

Useful in every pipeline:

| Option | Why |
| --- | --- |
| `--retries 2` | A test that passes on a retry is reported as flaky, with what differed, and does not fail the build |
| `--quarantine quarantine.json` | Known failures still run and are reported, but do not fail the build until their date |
| `--shard 1/3` | Split the suite across three machines |
| `--tag smoke`, `--not-tag slow` | A quick gate on every push, the rest nightly |
| `--workers 4` | Otherwise as many as the machine has room for |

**The sandbox.** Chromium's sandbox is on unless you turn it off. Most CI containers do not allow a browser one, and Chromium then does not start. The Docker image and the GitHub Action therefore set `BLOODTEST_NO_SANDBOX=1`; with `install.sh` on such a machine, set it yourself or pass `--no-sandbox`. Without a sandbox, test only sites you trust.

**Secrets.** Put tokens in `BLOODTEST_HEADERS` (a JSON object of headers for every request) and other values that must not appear in a report in `BLOODTEST_SECRETS` (a JSON list). Both come from the CI system's secret store, never from the command line.

## GitHub Actions

```yaml
jobs:
  e2e:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm start &          # whatever starts what you test
      - uses: tonymcgarry/bloodtest@v0.2.0
        with:
          folder: tests
          base-url: http://127.0.0.1:3000
          args: --retries 2
```

The action installs Blood and bloodtest (cached after the first run), finds Chrome, runs the tests and uploads `report.html`, `junit.xml` and `report.json` as an artifact. Across machines:

```yaml
    strategy:
      matrix:
        shard: [1, 2, 3]
    steps:
      - uses: tonymcgarry/bloodtest@v0.2.0
        with:
          args: --shard ${{ matrix.shard }}/3
          artifact-name: bloodtest-report-${{ matrix.shard }}
```

To show results on the pull request, add a JUnit reporter after it, such as `mikepenz/action-junit-report` with `report_paths: bloodtest-report/junit.xml`.

## GitLab CI

```yaml
e2e:
  image: ghcr.io/tonymcgarry/bloodtest:0.2.0
  script:
    - bloodtest run tests --base-url "$APP_URL" --retries 2 --junit junit.xml --html report.html
  artifacts:
    when: always
    paths: [report.html]
    reports:
      junit: junit.xml
```

GitLab shows the JUnit results on the merge request and in the pipeline's Tests tab.

## Jenkins

```groovy
pipeline {
  agent { docker { image 'ghcr.io/tonymcgarry/bloodtest:0.2.0'; args '--entrypoint=' } }
  stages {
    stage('e2e') {
      steps { sh 'bloodtest run tests --base-url "$APP_URL" --retries 2 --junit junit.xml --html report.html' }
    }
  }
  post {
    always {
      junit 'junit.xml'
      archiveArtifacts artifacts: 'report.html', allowEmptyArchive: true
    }
  }
}
```

The JUnit plugin shows flaky tests as passed with their earlier failure attached (`<flakyFailure>`). To open `report.html` inside Jenkins, use the HTML Publisher plugin; its content security policy has to allow inline scripts for the report, since the file is self-contained.

## Azure DevOps

```yaml
pool: { vmImage: ubuntu-24.04 }
container: ghcr.io/tonymcgarry/bloodtest:0.2.0
steps:
  - script: bloodtest run tests --base-url "$(APP_URL)" --retries 2 --junit junit.xml --html report.html
    displayName: End-to-end tests
  - task: PublishTestResults@2
    condition: always()
    inputs: { testResultsFormat: JUnit, testResultsFiles: junit.xml, testRunTitle: bloodtest }
  - publish: report.html
    condition: always()
    artifact: bloodtest-report
```

## Any other system, or your own runner

```bash
git clone --depth 1 --branch v0.2.0 https://github.com/tonymcgarry/bloodtest ~/bloodtest-src
~/bloodtest-src/install.sh                 # Blood, then the command, into ~/.bloodtest
export PATH="$HOME/.bloodtest/bin:$PATH"
bloodtest doctor                           # says what is missing
bloodtest run tests --junit junit.xml --html report.html
```

It needs Clang 16 or newer and a Chrome or Chromium (`curl` is only needed by `install-blood.sh` at setup time). Cache `~/.blood`, `~/.bloodtest` and the compile cache (`~/.cache/blood` and `~/.cache/bloodtest` on Linux, `~/Library/Caches` on macOS) between runs: the first compile takes about ten seconds and the next about one.

## Docker

```bash
docker run --rm -v "$PWD/tests:/tests" --network host ghcr.io/tonymcgarry/bloodtest:0.2.0 run /tests --base-url http://127.0.0.1:3000
```

The image holds Blood, bloodtest and Chromium, runs as an ordinary user, and is the way to run bloodtest on Windows and on Intel Macs. To build it yourself: `docker build -t bloodtest .` in a checkout.

## Test management

### TestRail

State a test with its case id: `t.test_case(bloodtest.case("C1234", []), "an order is paid") { page => … }`. The JUnit file then carries the id as a `test_id` property on that test, which is what TestRail's command line reads:

```bash
trcli -y -h https://example.testrail.io --project "Shop" -u "$TR_USER" -k "$TR_KEY" parse_junit -f junit.xml --title "bloodtest $CI_COMMIT_SHA" --case-matcher property
```

### Xray (Jira)

The case id is also written as the `test_key` property, so use the Jira key of the Xray test: `bloodtest.case("SHOP-812", ["SHOP-640"])`. The rules a case names go out as `requirements`, which Xray links to the stories they are keys of. Import with Xray's JUnit endpoint:

```bash
curl -H "Authorization: Bearer $XRAY_TOKEN" -H "Content-Type: text/xml" --data-binary @junit.xml \
  "https://xray.cloud.getxray.app/api/v2/import/execution/junit?projectKey=SHOP"
```

Evidence a test kept is listed in its output as `[[ATTACHMENT|path]]`, which Xray, Jenkins and GitLab attach.

### Allure

```bash
bloodtest run tests --allure allure-results
allure serve allure-results
```

Each test is written with its steps, its attempts, its tags as labels and its pictures as attachments. Flaky tests are marked as such.

## What has and has not been tried

The JUnit file is checked for well-formedness and content by bloodtest's own tests, and the Allure results for their structure. The recipes above follow each system's documented format, but they have not each been run in that system from this repository: if one does not work as written, please open an issue with what the system said.
