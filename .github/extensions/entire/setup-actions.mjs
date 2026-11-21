import { shellQuote } from "./shell.mjs";

export const setupActions = {
    terminal: { title: "Project terminal", cli: false },
    "install-homebrew": {
        title: "Install Entire with Homebrew", cli: false,
        note: "Installs the Entire CLI and Git remote helper on this Mac using Homebrew.",
    },
    "install-script": {
        title: "Install Entire with the official script", cli: false,
        note: "Downloads and runs Entire's installer from entire.com. It installs executables in ~/.local/bin.",
    },
    version: { title: "Check Entire installation" },
    enable: { title: "Enable session tracking" },
    agents: { title: "Connect Copilot CLI" },
    session: { title: "Check the recorded session" },
    login: { title: "Sign in to Entire" },
    mirror: {
        title: "Mirror a GitHub repository",
        note: "Hosts a copy of the GitHub repository you select on Entire. Review access and region in the wizard.",
    },
    "create-repository": { title: "Create an Entire repository" },
    "create-project": { title: "Create an Entire project" },
    connect: {
        title: "Connect this checkout to Entire",
        note: "Changes this checkout's origin to Entire. An existing origin is kept under the backup name when supplied.",
    },
    push: {
        title: "Publish this branch",
        note: "Uploads this branch's source code and, when enabled, recorded session logs. Check repository visibility first.",
    },
    trail: {
        title: "Create a Trail",
        note: "Creates a Trail and publishes its branch. This does not commit changes or switch this checkout.",
    },
    "brain-install": {
        title: "Install the Brain plugin",
        note: "Installs the Brain plugin once for your user account, so every repository on this machine can use it.",
    },
    "brain-check": { title: "Check installed plugins" },
    "brain-setup": {
        title: "Build the local Brain",
        note: "Builds local repository context without token-spending backfill or a background watcher.",
    },
    "brain-connect": {
        title: "Connect Brain to Entire",
        note: "Binds this repository's Brain to its hosted Brain on Entire and runs a first sync. Memories stay local until you connect.",
    },
    "brain-background": {
        title: "Enable background Brain updates",
        note: "Enables backfill and a machine-wide watcher. Background distillation can spend agent tokens.",
    },
};

export function setupCommand(action, params = {}, { platform, cli = "entire" } = {}) {
    if (!Object.hasOwn(setupActions, action)) throw new Error("Unknown setup action.");
    const entire = cli === "entire" ? cli : shellQuote(cli);
    switch (action) {
        case "terminal": return "";
        case "install-homebrew":
            if (platform !== "darwin") throw new Error("Homebrew installation is available here only on macOS.");
            return "brew install --cask entireio/tap/entire";
        case "install-script":
            if (!["darwin", "linux"].includes(platform)) throw new Error("Use the installation instructions for this operating system.");
            return "bash -o pipefail -c 'curl -fsSL https://entire.com/install.sh | bash'";
        case "version": return `${entire} version`;
        case "enable": return `${entire} enable`;
        case "agents": return `${entire} agent list && ${entire} agent add copilot-cli`;
        case "session": return `${entire} session current`;
        case "login": return `${entire} login`;
        case "mirror": return `${entire} repo mirror add`;
        case "create-repository": return `${entire} repo create`;
        case "create-project": return `${entire} project create`;
        case "connect": {
            if (typeof params.repository !== "string" ||
                !/^\/(?:gh|et)\/[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(params.repository) ||
                params.repository.split("/").some(part => part === "." || part === "..")) {
                throw new Error("Enter a repository reference such as /gh/OWNER/REPO or /et/PROJECT/REPO.");
            }
            const backup = params.backup ?? "";
            if (typeof backup !== "string" || (backup && (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(backup) || backup === "origin"))) {
                throw new Error("Choose an unused backup remote name other than origin, using letters, numbers, dots, dashes or underscores.");
            }
            const preserve = backup ? `git remote rename origin ${shellQuote(backup)} && ` : "";
            return `${preserve}${entire} repo remote add origin ${shellQuote(params.repository)} && git remote -v`;
        }
        case "push": return "git push -u origin HEAD";
        case "trail": {
            const title = typeof params.title === "string" ? params.title.trim() : "";
            if (!title || title.length > 200 || /[\u0000-\u001f\u007f]/.test(title)) {
                throw new Error("Enter a Trail title of 1 to 200 characters on one line.");
            }
            return `${entire} trail create ${shellQuote(`--title=${title}`)}`;
        }
        case "brain-install": return `${entire} plugin install brain`;
        case "brain-check": return `${entire} plugin list`;
        case "brain-setup": return `${entire} brain setup --no-backfill --no-daemon`;
        case "brain-connect": return `${entire} brain connect && ${entire} brain status`;
        case "brain-background": return `${entire} brain setup --backfill --daemon`;
    }
}
