import { setupActions, setupCommand } from "./setup-actions.mjs";

const enablementPrompt = `Follow every step in the Entire setup guide open in this canvas, using it as the source of truth. Work only in this project, verify the current state before acting, and explain each result.

1. Check whether the Entire CLI is installed. If it is missing, identify the appropriate install option from the guide, explain it, and ask before installing. Verify the installation afterward.
2. Enable Entire session recording with the interactive setup. Explain the changes and ask before proceeding. Then connect Copilot CLI by checking the configured agents and adding copilot-cli if it is missing. Do not claim the current session was recorded; verify using the guide's checks.
3. Sign in with entire login. Let me complete any browser or device authentication; never ask me to share credentials.
4. Ask me which Entire project and repository to use, and whether I want to create an Entire repository or mirror a GitHub repository. Explain that a project can contain multiple repositories. Do not create the project or repository until I confirm. Then connect this checkout to the selected repository. Show the current Git remotes first; preserve any existing origin under a backup name rather than overwriting or deleting it. Review repository visibility and explain that publishing uploads source code and may include recorded session logs. Ask before changing remotes or pushing, then publish the intended branch and verify it.
5. Set up Brain in three sub-steps, asking before each change and verifying each result using the guide:
   5.1. Check whether the Brain plugin is already installed globally for my user with entire plugin list. If it is missing, install it with entire plugin install brain.
   5.2. Set up Brain for this repository using the guide's default local setup without backfill or a background watcher; do not enable either unless I ask. Verify it with entire brain status.
   5.3. Optionally connect this repository's Brain to Entire with entire brain connect. Ask me first, and only offer it once I am signed in and this checkout is connected to an Entire repository.

Use the guide's supported commands and checks rather than guessing. Stop and ask me whenever a choice or confirmation is needed. Never report a step complete unless its result has been verified.`;

const firstTrailPrompt = `Create a new Entire Trail "Update the readme saying that this project has Joined the Rebellion"
Create a new branch, and update the readme, and push the code
Attach this branch to the Trail you have created
Open the trail`;

const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
};

async function writeClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return;
    } catch {}
    // Clipboard API can be blocked in embedded canvases; fall back to a hidden textarea.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand?.("copy");
    area.remove();
    if (!copied) throw new Error("Copy failed");
}

function copyButton(getText, label, buttonText = "Copy") {
    const button = node("button", buttonText, "setup-copy");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    let reset;
    button.addEventListener("click", async () => {
        if (button.disabled) return;
        clearTimeout(reset);
        try {
            await writeClipboard(getText());
            button.textContent = "Copied";
        } catch {
            button.textContent = "Failed";
        }
        reset = setTimeout(() => { button.textContent = buttonText; }, 1500);
    });
    return button;
}

function copyBlock(text, label = "Copy") {
    const wrapper = node("div", null, "setup-copy-block");
    const pre = node("pre", text, "setup-commands");
    const button = copyButton(() => pre.textContent, label);
    wrapper.append(pre, button);
    return { wrapper, pre, button };
}

export function renderSetup(target, { overview, get, section = "all", error, onOverview, onDone, embedded = false }) {
    const pageDocument = document;
    let disposed = false, checking = false, timer, nextStep, launching = false;
    let state = overview;
    let localChecks = {}, cloudChecks = {}, cloudRefresh, trailsButton;
    const stages = new Map(), actions = [];
    const view = node("section", null, "setup-view");
    if (!embedded) view.append(node("h2", section === "brain" ? "Add a Brain to this project" : "Your path to a first Trail"));
    view.append(node("p", "Follow the connected steps below. Every command reuses the same project terminal by default. Finish the previous command before running the next; select Open in a new terminal only when you need a separate shell."),
        node("p", state.repoPath, "setup-project"));
    const issue = node("p", error || state.status.error, "notice");
    issue.hidden = !(error || state.status.error);
    view.append(issue);
    const progress = node("p", "Checking what is missing...", "setup-progress");
    progress.setAttribute("role", "status");
    const refresh = node("button", "Check progress");
    refresh.type = "button";
    refresh.addEventListener("click", () => checkProgress());
    const done = node("button", section === "brain" ? "Open Brain" : "Browse Trails");
    done.type = "button";
    done.hidden = true;
    done.addEventListener("click", () => onDone?.());
    const toolbar = node("div", null, "setup-toolbar");
    toolbar.append(refresh, done);
    view.append(progress, toolbar);
    if (section !== "brain") {
        const choice = node("section", null, "setup-prompt-choice");
        choice.append(node("h3", "Choose how to get started"),
            node("p", "Option 1: Follow the step-by-step instructions in this guide."));
        const separator = node("p", "or", "setup-or");
        separator.setAttribute("aria-hidden", "true");
        choice.append(separator,
            node("p", "Option 2: Copy the Entire enablement prompt and give it to your agent."));
        const promptPreview = node("details", null, "setup-prompt-preview");
        promptPreview.append(node("summary", "Preview the prompt"), node("pre", enablementPrompt, "setup-commands"));
        const promptRow = node("div", null, "setup-prompt-actions");
        promptRow.append(copyButton(() => enablementPrompt, "Copy Entire enablement prompt", "Copy Entire enablement prompt"),
            promptPreview);
        choice.append(promptRow);
        view.append(choice);
    }
    const list = node("ol", null, "setup-steps");
    view.append(list);

    function stage(id, title, description, optional = false, { number, parent, parentId, group = false } = {}) {
        const item = node("li", null, "setup-step");
        const details = node("details");
        const heading = node("summary");
        const marker = node("span", number || (optional ? "+" : String(stages.size + 1)), "setup-number");
        marker.setAttribute("aria-hidden", "true");
        const text = node("span", null, "setup-heading");
        const status = node("span", "Not checked yet", "setup-state");
        text.append(node("strong", optional ? `${title} (optional)` : title), status);
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.disabled = true;
        checkbox.setAttribute("aria-label", `${title}: verified completion`);
        heading.append(marker, text, checkbox);
        const body = node("div", null, "setup-step-body");
        body.append(node("p", description));
        details.append(heading, body);
        item.append(details);
        (parent || list).append(item);
        stages.set(id, { id, title, item, details, status, checkbox, optional, parent, parentId, group, complete: null });
        return body;
    }

    function action(target, id, { description, fields = [], ready = () => true, blockedReason = () => "" } = {}) {
        const definition = setupActions[id];
        const card = node("section", null, "setup-action");
        card.append(node("h4", definition.title));
        if (description) card.append(node("p", description, "muted"));
        const inputs = fields.map(field => {
            const label = node("label", field.label, "setup-field");
            const input = node("input");
            input.type = "text";
            input.value = field.value || "";
            input.placeholder = field.placeholder || "";
            input.required = Boolean(field.required);
            input.maxLength = field.name === "title" ? 200 : 256;
            label.append(input);
            card.append(label);
            return { ...field, input };
        });
        const { wrapper: commandBlock, pre: command, button: copy } = copyBlock("", `${definition.title}: copy command`);
        card.append(commandBlock);
        if (definition.note) card.append(node("p", definition.note, "setup-note"));
        const newLabel = node("label", null, "setup-consent");
        const newTerminal = node("input");
        newTerminal.type = "checkbox";
        newTerminal.checked = false;
        newLabel.append(newTerminal, node("span", "Open in a new terminal"));
        card.append(newLabel);
        const run = node("button", "Run in terminal", "setup-run");
        run.type = "button";
        run.setAttribute("aria-label", `${definition.title}: run in terminal`);
        const blocked = node("p", null, "setup-action-feedback");
        const feedback = node("p", null, "setup-action-feedback");
        feedback.setAttribute("role", "status");
        const values = () => Object.fromEntries(inputs.map(field => [field.name, field.input.value.trim()]));
        function update() {
            let valid = !inputs.some(field => field.required && !field.input.value.trim());
            try { command.textContent = setupCommand(id, values(), { platform: state.platform }); }
            catch (error) { command.textContent = error.message; valid = false; }
            copy.disabled = !valid;
            const available = ready();
            run.disabled = launching || !valid || !available;
            blocked.textContent = available ? "" : blockedReason();
            blocked.hidden = !blocked.textContent;
        }
        for (const { input } of inputs) input.addEventListener("input", update);
        run.addEventListener("click", async () => {
            if (run.disabled) return;
            launching = true;
            for (const update of actions) update();
            feedback.className = "setup-action-feedback";
            feedback.textContent = "Opening tutorial terminal...";
            try {
                await get("setup-terminal", { action: id, ...values(), ...(newTerminal.checked ? { newTerminal: "true" } : {}) },
                    { method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" } });
                if (disposed) return;
                newTerminal.checked = false;
                feedback.textContent = "Command sent to the tutorial terminal. Finish there; only verified results check off the step.";
                await checkProgress();
            } catch (error) {
                if (!disposed) {
                    feedback.className = "error";
                    feedback.textContent = error.message;
                }
            } finally { launching = false; if (!disposed) for (const update of actions) update(); }
        });
        actions.push(update);
        update();
        card.append(run, blocked, feedback);
        target.append(card);
    }
    const installed = () => state.cliAvailable !== false;
    const enabled = () => installed() && state.status.enabled;
    const hosted = () => enabled() && state.hosted;
    if (section !== "brain" || !installed()) {
        const install = stage("install", "Install Entire CLI", "The CLI runs on this project's machine. Nothing is installed until you run one of these commands.");
        if (state.platform === "darwin") action(install, "install-homebrew", { description: "Recommended on macOS. Homebrew must already be installed." });
        if (["darwin", "linux"].includes(state.platform)) {
            const alternative = node("details");
            alternative.append(node("summary", "Use the official install script instead"));
            action(alternative, "install-script", { description: "Follow any PATH instructions printed by the installer." });
            install.append(alternative);
        }
        const link = node("a", "Installation instructions");
        link.href = "https://docs.entire.com/installation";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        install.append(link);
        action(install, "version", { ready: installed });
    }
    if (section !== "brain") {
        const sessions = stage("sessions", "Enable session tracking", "Run interactive setup and review the hooks it installs. Then connect Copilot CLI and start a new agent session so recording can begin.");
        action(sessions, "enable", { ready: installed });
        const agents = stage("agents", "Connect Copilot CLI", "Install Copilot's recording hooks, then start a new agent session. This checkbox checks that Copilot hooks are installed, not that a new session has already been recorded.");
        action(agents, "agents", { ready: enabled });
        action(agents, "session", { ready: enabled,
            description: "Check the reported worktree: this command may fall back to a session from another worktree." });
        const cloud = stage("cloud", "Use the Entire cloud platform", "New sessions are recorded locally once tracking and hooks are enabled. Sign-in and repository status are checked once when this guide opens. Recheck after signing in or changing the repository.", false, { number: "4", group: true });
        cloudRefresh = node("button", "Recheck cloud status", "setup-cloud-refresh");
        cloudRefresh.type = "button";
        cloudRefresh.addEventListener("click", checkCloud);
        cloud.append(cloudRefresh);
        const nested = node("ol", null, "setup-steps setup-substeps");
        cloud.append(nested);
        const login = stage("login", "Sign in or create an account", "Run entire login and finish in your browser. You can sign in to an existing account or create one during login.", false, { number: "4.1", parent: nested, parentId: "cloud" });
        action(login, "login", { ready: installed });
        const hosting = stage("hosting", "Choose how to host your repository", "Create an Entire repository or mirror a GitHub repository.", false, { number: "4.2", parent: nested, parentId: "cloud" });
        const choices = node("section", null, "setup-hosting");
        const select = node("select");
        select.setAttribute("aria-label", "Repository hosting option");
        for (const [value, text] of [["create", "Create an Entire Repository"], ["mirror", "Mirror GitHub Repository"]]) {
            const option = node("option", text);
            option.value = value;
            select.append(option);
        }
        select.value = "create";
        const native = node("section");
        native.append(node("p", "A project contains one or many repositories. Creating a project is optional: use an existing project, or create one first and then choose it in the repository wizard. This step is complete once this checkout is attached to an Entire repository."));
        action(native, "create-project", { ready: enabled, description: "Optional. Choose the owner, project name and processing region in the interactive wizard." });
        action(native, "create-repository", { ready: enabled, description: "Select an existing project or the one you just created, then review the repository name and visibility." });
        const mirror = node("section");
        action(mirror, "mirror", { ready: enabled });
        mirror.hidden = true;
        select.addEventListener("change", () => {
            native.hidden = select.value !== "create";
            mirror.hidden = select.value !== "mirror";
        });
        choices.append(select, native, mirror);
        hosting.append(choices);
        const connect = stage("connect", "Connect this local checkout to Entire", "Use the repository reference from the previous step. Existing remotes are never overwritten.", false, { number: "4.3", parent: nested, parentId: "cloud" });
        action(connect, "connect", { ready: enabled, fields: [
            { name: "repository", label: "Entire repository reference", placeholder: "/gh/OWNER/REPO or /et/PROJECT/REPO", required: true },
            { name: "backup", label: "Preserve existing origin as (leave empty if none)", value: state.hasOrigin && !state.hosted ? "github" : "" },
        ], description: "Copy the reference from the repository wizard. Choose an unused backup name. If adding origin fails after renaming, the original remote stays under that name; clear this field before retrying." });
        const publish = stage("publish", "Publish your branch", "Review repository visibility before uploading source and recorded session logs. Commit intended changes first. New repositories also need their intended base branch published.", false, { number: "4.4", parent: nested, parentId: "cloud" });
        action(publish, "push", {
            ready: hosted,
            blockedReason: () => !installed() ? "Install the Entire CLI before publishing."
                : !enabled() ? "Enable session tracking in Step 2 before publishing."
                    : "Connect this checkout's origin to Entire in Step 4.3 before publishing.",
        });
        const trail = stage("trail", "Create your first Trail with your agent", "Ask Copilot or another coding agent to create a branch, create a Trail for that branch, update the code, commit and push, then open the Trail in this canvas.", false, { number: "5" });
        trailsButton = node("button", "Browse Trails");
        trailsButton.type = "button";
        trailsButton.hidden = true;
        trailsButton.addEventListener("click", () => onDone?.());
        trail.append(node("p", "Copy this example into your agent's conversation. This is a prompt, not a terminal command; it does not run automatically."),
            copyBlock(firstTrailPrompt, "Copy agent prompt").wrapper,
            node("p", "In a Copilot-managed worktree, let the agent use the app's branch controls or the prepared branch rather than switching another session's checkout.", "muted"),
            trailsButton);
    }
    {
        const inBrain = section === "brain";
        const number = inBrain ? (stages.has("install") ? "2" : "1") : "6";
        const brain = stage("brain", "Add repository memory with Brain", inBrain
            ? "Install Brain once on this machine, build it for this repository, then optionally connect it to Entire."
            : "Optional: build searchable repository context. Brain is not required for Trails.", !inBrain, { number, group: true });
        const nested = node("ol", null, "setup-steps setup-substeps");
        brain.append(nested);
        const install = stage("brain-install", "Install Brain on this machine", "Brain is an Entire plugin installed once for your user account and shared by every repository. Skip this if the check below is already complete.", false, { number: `${number}.1`, parent: nested, parentId: "brain" });
        action(install, "brain-install", { ready: installed });
        action(install, "brain-check", { ready: installed, description: "Lists installed plugins. Look for brain in the output." });
        const setup = stage("brain-setup", "Set up Brain on this repository", "Build the local Brain for this checkout. This default spends no agent tokens.", false, { number: `${number}.2`, parent: nested, parentId: "brain" });
        action(setup, "brain-setup", {
            ready: () => enabled() && stages.get("brain-install")?.complete !== false,
            blockedReason: () => !enabled() ? "Enable session tracking before setting up Brain." : `Install the Brain plugin in Step ${number}.1 first.`,
        });
        const background = node("details");
        background.append(node("summary", "Optional background updates (can spend tokens)"));
        action(background, "brain-background", { ready: () => enabled() && stages.get("brain-setup")?.complete === true });
        setup.append(background);
        const connect = stage("brain-connect", "Connect Brain to Entire", "Sync this repository's Brain with its hosted Brain on Entire. Requires an Entire sign-in and this checkout attached to an Entire repository.", true, { number: `${number}.3`, parent: nested, parentId: "brain" });
        action(connect, "brain-connect", {
            ready: () => hosted() && stages.get("brain-setup")?.complete === true,
            blockedReason: () => stages.get("brain-setup")?.complete !== true ? `Set up Brain on this repository in Step ${number}.2 first.`
                : inBrain ? "Connect this checkout to an Entire repository in the Trails setup guide first."
                    : "Connect this checkout's origin to Entire in Step 4.3 first.",
        });
    }
    view.append(node("p", "Checkboxes are read-only checks, not a record of clicks. Unchecked means missing; a dash means not verified. Progress refreshes every 10 seconds while visible, except for the sign-in and repository checks in Step 4.", "muted"));
    target.replaceChildren(view);

    function updateChecks() {
        const { login, hosting } = cloudChecks;
        const cloudReady = login?.complete === true && hosting?.complete === true;
        const cloudJustReady = cloudReady && stages.get("cloud")?.complete !== true;
        const brainSteps = ["brain-install", "brain-setup"].map(id => localChecks[id]);
        const checks = { ...localChecks, ...cloudChecks, cloud: {
            complete: cloudReady ? true : login?.complete === false || hosting?.complete === false ? false : null,
            detail: [login?.detail, hosting?.detail].filter(Boolean).join(" ") || "Checking sign-in and repository status.",
        }, brain: {
            complete: brainSteps.every(step => step?.complete === true) ? true : brainSteps.some(step => step?.complete === false) ? false : null,
            detail: [...brainSteps, localChecks["brain-connect"]].map(step => step?.detail).filter(Boolean).join(" ") || "Checking Brain status.",
        } };
        // Repo visibility alone does not verify this checkout's origin or a branch push.
        if (hosting?.complete !== true) checks.publish = hosting;
        for (const [id, stage] of stages) {
            const result = checks[id] || { complete: null, detail: "Not verified yet." };
            if ((result.complete === true && stage.complete !== true) || (cloudJustReady && stage.parentId === "cloud")) stage.details.open = false;
            stage.complete = result.complete;
            stage.checkbox.checked = result.complete === true;
            stage.checkbox.indeterminate = result.complete === null;
            stage.status.textContent = `${result.complete === true ? "Complete" : result.complete === false ? "Missing" : "Not verified"} · ${result.detail}`;
            stage.item.setAttribute("data-state", result.complete === true ? "complete" : result.complete === false ? "missing" : "unknown");
        }
        const required = [...stages.values()].filter(stage => !stage.optional && !stage.parent);
        const optional = stage => stage.optional || Boolean(stage.parentId && stages.get(stage.parentId).optional);
        const next = [...stages.values()].find(stage => !optional(stage) && !stage.group && stage.complete !== true
            && !(stage.parentId === "cloud" && cloudReady));
        for (const stage of stages.values()) stage.item.setAttribute("data-next", String(stage.id === next?.id));
        if (next && next.id !== nextStep) {
            if (next.parentId) stages.get(next.parentId).details.open = true;
            next.details.open = true;
        }
        nextStep = next?.id;
        progress.textContent = next ? `Next: ${next.title}. ${required.filter(stage => stage.complete === true).length} of ${required.length} checks complete.`
            : "All required checks are complete.";
        done.hidden = !onDone || (section === "brain" ? stages.get("brain")?.complete !== true : !hosted());
        if (trailsButton) trailsButton.hidden = !onDone || !hosted();
        for (const update of actions) update();
    }
    async function checkCloud() {
        if (disposed || cloudRefresh.disabled) return;
        cloudRefresh.disabled = true;
        cloudRefresh.textContent = "Checking cloud status...";
        try {
            const result = await get("setup-cloud");
            if (!result?.login || !result?.hosting) throw new Error("Invalid cloud status response.");
            cloudChecks = result;
        } catch (error) {
            const unknown = { complete: null, detail: `Could not check cloud status: ${error.message}` };
            cloudChecks = { login: unknown, hosting: unknown };
        } finally {
            if (!disposed) {
                cloudRefresh.disabled = false;
                cloudRefresh.textContent = "Recheck cloud status";
                updateChecks();
            }
        }
    }
    async function checkProgress() {
        if (disposed || checking) return;
        clearTimeout(timer);
        checking = true;
        refresh.disabled = true;
        try {
            const result = await get("setup-progress");
            if (disposed) return;
            if (!result?.overview || !result?.checks) throw new Error("The project progress check returned an invalid response.");
            const wasHosted = state.hosted;
            state = result.overview;
            issue.textContent = state.status.error || "";
            issue.hidden = !state.status.error;
            onOverview?.(state);
            localChecks = result.checks;
            updateChecks();
            // A newly attached Entire origin can now resolve its repository; recheck instead of waiting for a manual click.
            if (cloudRefresh && state.hosted && !wasHosted) checkCloud();
        } catch (error) {
            if (!disposed) {
                localChecks = {};
                updateChecks();
                progress.textContent = `Progress could not be checked: ${error.message}`;
            }
        } finally {
            checking = false;
            if (!disposed) {
                refresh.disabled = false;
                timer = setTimeout(() => {
                    if (pageDocument.hidden) scheduleOnReturn();
                    else checkProgress();
                }, 10000);
                timer.unref?.();
            }
        }
    }
    function scheduleOnReturn() {
        timer = setTimeout(() => { if (!pageDocument.hidden) checkProgress(); else scheduleOnReturn(); }, 10000);
        timer.unref?.();
    }
    const checkOnReturn = () => { if (!pageDocument.hidden) checkProgress(); };
    pageDocument.addEventListener?.("visibilitychange", checkOnReturn);
    localChecks = {
        install: { complete: installed(), detail: installed() ? "CLI detected." : "CLI is missing." },
        sessions: { complete: Boolean(state.status.enabled), detail: "Session tracking status." },
    };
    updateChecks();
    checkProgress();
    if (cloudRefresh) checkCloud();
    return () => {
        disposed = true;
        clearTimeout(timer);
        pageDocument.removeEventListener?.("visibilitychange", checkOnReturn);
    };
}
