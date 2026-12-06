/**
 * Minimal DOM overlay: intro card, objective caption, success line,
 * progress pips and a controls hint. Quiet serif type, no boxes.
 */
const CSS = `
#ui { position: fixed; inset: 0; pointer-events: none; z-index: 3;
  font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif; color: #eef2c4; }
#ui .caption { position: absolute; top: 44px; left: 50%; transform: translateX(-50%);
  max-width: min(86vw, 760px); text-align: center; font-style: italic; font-size: clamp(16px, 2.1vw, 23px);
  line-height: 1.35; text-shadow: 0 1px 2px rgba(0,0,0,.6), 0 0 24px rgba(0,20,18,.9);
  opacity: 0; transition: opacity .8s ease; }
#ui .caption.show { opacity: 1; }
#ui .success { position: absolute; top: 38%; left: 50%; transform: translate(-50%, -50%);
  font-style: italic; font-size: clamp(20px, 3vw, 34px); letter-spacing: .04em;
  color: #f4f7b4; text-shadow: 0 0 30px rgba(190,230,90,.45), 0 1px 3px rgba(0,0,0,.6);
  opacity: 0; transition: opacity 1s ease; white-space: nowrap; }
#ui .success.show { opacity: 1; }
#ui .pips { position: absolute; top: 18px; left: 50%; transform: translateX(-50%); display: flex; gap: 12px;
  opacity: 0; transition: opacity .8s; }
#ui .pips.show { opacity: .9; }
#ui .pip { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid rgba(238,242,196,.7); transition: all .6s; }
#ui .pip.done { background: #e9f08a; border-color: #e9f08a; box-shadow: 0 0 10px rgba(220,240,120,.7); }
#ui .pip.now { border-color: #f6f9c8; transform: scale(1.35); }
#ui .hint { position: absolute; bottom: 28px; left: 50%; transform: translateX(-50%);
  font-size: 13px; letter-spacing: .14em; text-transform: uppercase; font-family: ui-sans-serif, system-ui, sans-serif;
  color: rgba(238,242,196,.8); text-shadow: 0 1px 3px rgba(0,0,0,.7); opacity: 0; transition: opacity 1s; white-space: nowrap; }
#ui .hint.show { opacity: 1; }
#ui .intro { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: auto;
  background: radial-gradient(ellipse at center, rgba(2,14,14,.55) 0%, rgba(2,10,10,.85) 75%);
  transition: opacity 1.2s ease; }
#ui .intro.gone { opacity: 0; pointer-events: none; }
#ui .intro .card { text-align: center; max-width: min(88vw, 560px); padding: 0 16px; }
#ui .intro h1 { margin: 0 0 22px; font-weight: 300; font-style: italic; font-size: clamp(44px, 9vw, 92px);
  letter-spacing: .32em; padding-left: .32em; color: #eef4b8; text-shadow: 0 0 40px rgba(200,230,110,.35); }
#ui .intro p { margin: 0 0 12px; font-size: clamp(16px, 2.2vw, 20px); line-height: 1.5; color: #dfe6bf; }
#ui .intro p.you { font-style: italic; color: #f1f5c0; font-size: clamp(18px, 2.6vw, 24px); margin-top: 18px; }
#ui .intro .controls { margin-top: 26px; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 12px;
  letter-spacing: .16em; text-transform: uppercase; color: rgba(223,230,191,.75); line-height: 2; }
#ui .intro button { margin-top: 26px; pointer-events: auto; cursor: pointer; font: italic 20px Georgia, serif;
  color: #0b1a16; background: #e4ec8e; border: 0; border-radius: 999px; padding: 11px 34px;
  box-shadow: 0 0 30px rgba(220,240,120,.35); transition: transform .2s, box-shadow .2s; }
#ui .intro button:hover { transform: scale(1.05); box-shadow: 0 0 44px rgba(220,240,120,.55); }
#ui .intro button:focus-visible { outline: 2px solid #f6f9c8; outline-offset: 4px; }
`;

export class UI {
  private root: HTMLDivElement;
  private cap: HTMLDivElement;
  private succ: HTMLDivElement;
  private pips: HTMLDivElement;
  private hint: HTMLDivElement;
  private intro: HTMLDivElement;
  private capText = '';
  private succTimer = 0;

  constructor(onBegin: () => void, showIntro: boolean) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.id = 'ui';
    this.root.innerHTML = `
      <div class="caption" aria-live="polite"></div>
      <div class="pips"><span class="pip"></span><span class="pip"></span><span class="pip"></span><span class="pip"></span></div>
      <div class="success" aria-live="polite"></div>
      <div class="hint">Move the mouse to blow &nbsp;·&nbsp; Hold the button for a strong gust</div>
      <div class="intro${showIntro ? '' : ' gone'}">
        <div class="card">
          <h1>wind</h1>
          <p>Dawn in the Sundarbans. A boatman is trying to find his way home through the mangroves.</p>
          <p>Duckweed, mist and a tiger stand in his way.</p>
          <p class="you">You are the wind. Clear his path.</p>
          <div class="controls">Move the mouse to blow<br>Hold the button for a strong gust<br>Blow at whatever glows</div>
          <button type="button">Begin</button>
        </div>
      </div>`;
    document.body.appendChild(this.root);
    this.cap = this.root.querySelector('.caption')!;
    this.succ = this.root.querySelector('.success')!;
    this.pips = this.root.querySelector('.pips')!;
    this.hint = this.root.querySelector('.hint')!;
    this.intro = this.root.querySelector('.intro')!;
    this.intro.querySelector('button')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.intro.classList.add('gone');
      onBegin();
    });
  }

  caption(text: string) {
    if (text === this.capText) return;
    this.capText = text;
    if (!text) { this.cap.classList.remove('show'); return; }
    this.cap.classList.remove('show');
    window.setTimeout(() => { if (this.capText === text) { this.cap.textContent = text; this.cap.classList.add('show'); } }, 350);
  }

  success(text: string) {
    this.succ.textContent = text;
    this.succ.classList.add('show');
    this.succTimer = 3.2;
  }

  progress(done: boolean[], current: number, show: boolean) {
    this.pips.classList.toggle('show', show);
    this.pips.querySelectorAll('.pip').forEach((p, i) => {
      p.classList.toggle('done', done[i]);
      p.classList.toggle('now', i === current && !done[i]);
    });
  }

  showHint(on: boolean) { this.hint.classList.toggle('show', on); }

  tick(dt: number) {
    if (this.succTimer > 0) { this.succTimer -= dt; if (this.succTimer <= 0) this.succ.classList.remove('show'); }
  }
}
