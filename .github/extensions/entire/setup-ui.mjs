import { setupActions, setupCommand } from "./setup-actions.mjs";

const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
};

export function renderSetup(target, { overview, get, section = "all", error, onOverview, onDone }) {
    const pageDocument = document;
    let disposed = false, checking = false, timer, nextStep;
    let state = overview;
    const stages = new Map(), actions = [];
    const view = node("section", null, "setup-view");
    view.append(node("h2", section === "brain" ? "Add a Brain to this project" : "Your path to a first Trail"),
        node("p", "Follow the connected steps below. Run a step in the terminal, then come back: the checkboxes update from real project checks."),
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
    const list = node("ol", null, "setup-steps");
    view.append(list);

    function stage(id, title, description, optional = false) {
        const item = node("li", null, "setup-step");
        const details = node("details");
        const heading = node("summary");
        const number = node("span", optional ? "+" : String(stages.size + 1), "setup-number");
        number.setAttribute("aria-hidden", "true");
        const text = node("span", null, "setup-heading");
        const status = node("span", "Not checked yet", "setup-state");
        text.append(node("strong", optional ? `${title} (optional)` : title), status);
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.disabled = true;
        checkbox.setAttribute("aria-label", `${title}: verified completion`);
        heading.append(number, text, checkbox);
        const body = node("div", null, "setup-step-body");
        body.append(node("p", description));
        details.append(heading, body);
        item.append(details);
        list.append(item);
        stages.set(id, { id, title, item, details, status, checkbox, optional, complete: null });
        return body;
    }

    function action(target, id, { description, fields = [], ready = () => true } = {}) {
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
        const command = node("pre", null, "setup-commands");
        card.append(command);
        let consent, launching = false;
        if (definition.confirmation) {
            const label = node("label", null, "setup-consent");
            consent = node("input");
            consent.type = "checkbox";
            label.append(consent, node("span", definition.confirmation));
            card.append(label);
        }
        const run = node("button", "Run in terminal");
        run.type = "button";
        run.setAttribute("aria-label", `${definition.title}: run in terminal`);
        const feedback = node("p", null, "setup-action-feedback");
        feedback.setAttribute("role", "status");
        const values = () => Object.fromEntries(inputs.map(field => [field.name, field.input.value.trim()]));
        function update() {
            let valid = !inputs.some(field => field.required && !field.input.value.trim());
            try { command.textContent = setupCommand(id, values(), { platform: state.platform }); }
            catch (error) { command.textContent = error.message; valid = false; }
            run.disabled = launching || !valid || !ready() || Boolean(consent && !consent.checked);
        }
        for (const { input } of inputs) input.addEventListener("input", update);
        consent?.addEventListener("change", update);
        run.addEventListener("click", async () => {
            if (run.disabled) return;
            launching = true;
            run.disabled = true;
            feedback.className = "setup-action-feedback";
            feedback.textContent = "Opening terminal...";
            try {
                await get("setup-terminal", { action: id, ...values(), ...(consent ? { confirmed: "true" } : {}) },
                    { method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" } });
                if (disposed) return;
                feedback.textContent = "Terminal opened. Finish there; only verified results check off the step.";
                if (consent) consent.checked = false;
                await checkProgress();
            } catch (error) {
                if (!disposed) { feedback.className = "error"; feedback.textContent = error.message; }
            } finally { launching = false; if (!disposed) update(); }
        });
        actions.push(update);
        update();
        card.append(run, feedback);
        target.append(card);
    }
    const installed = () => state.cliAvailable !== false;
    const enabled = () => installed() && state.status.enabled;
    const hosted = () => enabled() && state.hosted;
    if (section !== "brain" || !installed()) {
        const install = stage("install", "Install Entire CLI", "The CLI runs on this project's machine. Nothing is installed until you choose an action and confirm it.");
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
        const connect = stage("connect", "Connect this repository to Entire", "Sign in, choose a GitHub mirror or a new Entire repository, then connect its reference to origin. Existing remotes are never overwritten.");
        action(connect, "login", { ready: enabled });
        const choices = node("details");
        choices.append(node("summary", "Choose where to host the repository"));
        action(choices, "mirror", { ready: enabled });
        action(choices, "create-repository", { ready: enabled, description: "The interactive wizard lets you review the repository name and visibility." });
        connect.append(choices);
        action(connect, "connect", { ready: enabled, fields: [
            { name: "repository", label: "Entire repository reference", placeholder: "/gh/OWNER/REPO or /et/PROJECT/REPO", required: true },
            { name: "backup", label: "Preserve existing origin as (leave empty if none)", value: state.hasOrigin && !state.hosted ? "github" : "" },
        ], description: "Copy the reference from the repository wizard. Choose an unused backup name. If adding origin fails after renaming, the original remote stays under that name; clear this field before retrying." });
        const publish = stage("publish", "Publish your branch", "Review repository visibility before uploading source and recorded session logs. Commit intended changes first. New repositories also need their intended base branch published.");
        action(publish, "push", { ready: hosted });
        const trail = stage("trail", "Create your first Trail", "Use the feature branch prepared in Copilot. The CLI publishes the Trail without committing or switching this app-managed checkout. On a base branch it may derive a new remote branch from the title.");
        action(trail, "trail", { ready: hosted, fields: [
            { name: "title", label: "Trail title", placeholder: "Describe your change", required: true },
        ] });
    }
    if (section !== "publish") {
        const brain = stage("brain", "Add repository memory with Brain", "Optional: build searchable repository context. Brain is not required for Trails.", section !== "brain");
        action(brain, "brain", { ready: enabled });
        const background = node("details");
        background.append(node("summary", "Optional background updates (can spend tokens)"));
        action(background, "brain-background", { ready: () => enabled() && stages.get("brain")?.complete === true });
        brain.append(background);
    }
    view.append(node("p", "Checkboxes are read-only checks, not a record of clicks. Unchecked means missing; a dash means not verified. Checks run every 10 seconds while this page is visible.", "muted"));
    target.replaceChildren(view);

    function updateChecks(checks) {
        for (const [id, stage] of stages) {
            const result = checks[id] || { complete: null, detail: "Not verified yet." };
            stage.complete = result.complete;
            stage.checkbox.checked = result.complete === true;
            stage.checkbox.indeterminate = result.complete === null;
            stage.status.textContent = `${result.complete === true ? "Complete" : result.complete === false ? "Missing" : "Not verified"} · ${result.detail}`;
            stage.item.setAttribute("data-state", result.complete === true ? "complete" : result.complete === false ? "missing" : "unknown");
        }
        const required = [...stages.values()].filter(stage => !stage.optional);
        const next = required.find(stage => stage.complete !== true);
        for (const stage of stages.values()) stage.item.setAttribute("data-next", String(stage.id === next?.id));
        if (next && next.id !== nextStep) {
            next.details.open = true;
            nextStep = next.id;
        }
        progress.textContent = next ? `Next: ${next.title}. ${required.filter(stage => stage.complete === true).length} of ${required.length} checks complete.`
            : "All required checks are complete.";
        done.hidden = !onDone || (section === "brain" ? stages.get("brain")?.complete !== true : !hosted());
        for (const update of actions) update();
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
            state = result.overview;
            issue.textContent = state.status.error || "";
            issue.hidden = !state.status.error;
            onOverview?.(state);
            updateChecks(result.checks);
        } catch (error) {
            if (!disposed) {
                updateChecks({});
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
    updateChecks({
        install: { complete: installed(), detail: installed() ? "CLI detected." : "CLI is missing." },
        sessions: { complete: Boolean(state.status.enabled), detail: "Session tracking status." },
        connect: { complete: Boolean(state.hosted), detail: "Entire origin status." },
    });
    checkProgress();
    return () => {
        disposed = true;
        clearTimeout(timer);
        pageDocument.removeEventListener?.("visibilitychange", checkOnReturn);
    };
}
