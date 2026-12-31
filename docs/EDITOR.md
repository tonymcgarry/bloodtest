# Editor support

Blood ships a language server, `blood lsp`, and editor setup for VS Code, Zed, Neovim and Sublime Text: see [Blood's editors page](https://github.com/anomalyco/blood/blob/main/editors/README.md). It gives completion, errors as you type, go to definition and the documentation of a call on hover.

It works on a Blood workspace, and a folder of tests is not one by itself. One command makes it one:

```bash
bloodtest editor tests
```

That writes `workspace.blood`, `package.blood` and `package.lock` into `tests/`, and a copy of bloodtest's library into `tests/.bloodtest/`. Open `tests/` in your editor: typing `page.` now lists what a page can do, with each call's documentation, and a mistake is underlined before you run anything.

- Add `.bloodtest/` to `.gitignore`. The three files may be committed or ignored; `bloodtest run` takes no notice of them.
- Run it again after upgrading bloodtest, so the editor sees the library you run with.
- It does not write over a `workspace.blood` or `package.blood` that it did not write.

The same check from a terminal, without an editor: `cd tests && blood check`. It takes about three seconds, against about ten for a first `bloodtest list`.

This has been checked with `blood check` in a folder set up this way. It has not been tried in each editor, so tell us what you find.

## Snippets

[`editor/bloodtest.code-snippets`](../editor/bloodtest.code-snippets) has the calls you write most. In VS Code, copy it to `.vscode/bloodtest.code-snippets` in your project. Zed, Neovim (LuaSnip, `vsnip`) and Sublime Text read the same format or convert it.

| Type | Get |
| --- | --- |
| `btfile` | A whole test file |
| `bttest` | A test |
| `btgroup` | A group |
| `bteach` | Before and after each test |
| `btall` | Once before all tests of a group |
| `btstep` | A named step |
| `btsoft` | A soft expectation |
| `btframe` | Work inside an iframe |
| `btrole`, `btlabel`, `bttext`, `btid`, `btcss` | A locator |
| `btclick`, `btfill`, `btgoto` | An action |
| `bttextis`, `btvisible`, `btcount`, `bturl` | An expectation |
| `btrequest` | An API call with its status checked |
| `bthelper` | A helper that takes `page` |

## Without a language server

`bloodtest watch tests` compiles on every save and says what is wrong in a test writer's words, including what to write in place of a Playwright or Cypress call. `bloodtest pick URL` gives the locator of whatever you click.

## For a coding agent

Give it [`GUIDE.md`](../bloodtest/GUIDE.md), which is written to be all it needs, and have it run `bloodtest list` after each change. The [cookbook](COOKBOOK.md) and the [migration guide](MIGRATING.md) help when it is converting from another runner.
