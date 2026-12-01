import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { csvCell } from "./contact-consent";

describe("contact consent csv", () => {
  it("keeps a formula from running when the file is opened in a spreadsheet", () => {
    assert.equal(csvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
    assert.equal(csvCell("+1"), `"'+1"`);
    assert.equal(csvCell("Ana"), "Ana");
  });
});
