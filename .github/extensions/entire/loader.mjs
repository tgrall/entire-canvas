const followUps = [
    [5000, "Still working on it"],
    [12000, "This is taking a little longer than usual"],
];

const mascot = `
<svg class="marvin-loader__svg" viewBox="0 0 230.5 262" aria-hidden="true">
    <ellipse class="marvin-loader__shadow" cx="112" cy="252" rx="90" ry="8" fill="currentColor"/>
    <g class="marvin-loader__body" fill="currentColor">
        <path d="M130.11,1.5c11.92-3.19,24.62-1.56,35.34,4.54l56.86,32.37c1.72.98,1.39,3.56-.52,4.07l-125.74,33.68c-12.51,3.35-19.93,16.2-16.58,28.7l6.07,22.64c3.35,12.5,16.21,19.92,28.71,16.57l69.76-18.69,35.66,35.22c6.69,6.6,10.45,15.61,10.45,25.01v18.68c0,12.25-9.44,22.43-21.65,23.37l-116.43,8.92c-13.55,1.04-26.88-3.85-36.54-13.4l-38.82-38.36c-6.68-6.6-10.45-15.61-10.45-25v-18.68c0-12.25,9.44-22.43,21.65-23.37l10.98-.84c2.07-.16,2.81-2.82,1.11-4.02l-24.07-17.06c-4.46-3.16-7.67-7.78-9.08-13.05L.8,60.4c-3.35-12.5,4.07-25.35,16.58-28.7L130.11,1.5Z"/>
        <g class="marvin-loader__eyes">
            <path class="marvin-loader__eye" d="M172.32,86.07c0,9.97,7.59,17.44,17.97,17.44s17.97-7.48,17.97-17.44-7.85-17.44-17.97-17.44-17.97,7.48-17.97,17.44Z"/>
            <path class="marvin-loader__eye" d="M114.18,102.46c0,10.27,7.59,17.97,17.97,17.97s17.97-7.7,17.97-17.97-7.85-17.97-17.97-17.97-17.97,7.7-17.97,17.97Z"/>
        </g>
    </g>
</svg>`;

class CanvasLoader extends HTMLElement {
    #timers = [];

    connectedCallback() {
        const message = this.querySelector(".marvin-loader__msg");
        message.textContent = this.initialMessage;
        this.#timers = followUps.map(([delay, text]) => setTimeout(() => { message.textContent = text; }, delay));
    }

    disconnectedCallback() {
        this.#timers.forEach(clearTimeout);
        this.#timers = [];
    }
}

customElements.define("entire-loading", CanvasLoader);

export function createLoader(message = "Loading your data", { compact = false } = {}) {
    const loader = document.createElement("entire-loading");
    loader.className = compact ? "marvin-loader marvin-loader--compact" : "marvin-loader";
    loader.setAttribute("role", "status");
    loader.initialMessage = message;
    loader.innerHTML = `${mascot}<div class="marvin-loader__label"><span class="marvin-loader__msg"></span><span class="marvin-loader__dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span></div>`;
    loader.querySelector(".marvin-loader__msg").textContent = message;
    return loader;
}
