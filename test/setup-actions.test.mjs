import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setupCommand } from "../setup-actions.mjs";

test("setup commands preserve existing remotes and reject malformed repository references", () => {
    assert.equal(setupCommand("connect", { repository: "/gh/acme/widget", backup: "github" }),
        "git remote rename origin 'github' && entire repo remote add origin '/gh/acme/widget' && git remote -v");
    for (const repository of ["https://host/repo", "/gh/acme/widget;anything", "/et/../widget", "/gh/acme/widget/extra"]) {
        assert.throws(() => setupCommand("connect", { repository }), /repository reference/);
    }
    for (const backup of ["origin", "-other", "../other", "remote name"]) {
        assert.throws(() => setupCommand("connect", { repository: "/et/acme/widget", backup }), /backup remote/);
    }
    assert.throws(() => setupCommand("trail", { title: "title\nsecond line" }), /one line/);
    assert.throws(() => setupCommand("trail", { title: 10 }), /Trail title/);
    assert.throws(() => setupCommand("install-homebrew", {}, { platform: "linux" }), /macOS/);
    assert.throws(() => setupCommand("install-script", {}, { platform: "win32" }), /operating system/);
    assert.equal(setupCommand("create-project"), "entire project create");
});
