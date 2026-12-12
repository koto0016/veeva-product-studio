import type { Rect } from '../types';

/** Downscale an image (File or data URL) so references stay small enough to store. */
export async function downscaleImage(source: File | string, maxWidth = 1280): Promise<string> {
  const dataUrl =
    typeof source === 'string'
      ? source
      : await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('Could not read image'));
          reader.readAsDataURL(source);
        });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image'));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Injects a small listener into prototype HTML so Studio can ask which
 * elements sit inside a drawn rectangle (works in a sandboxed iframe via postMessage).
 */
export function withElementHintListener(html: string): string {
  const script = `
<script>
window.addEventListener('message', function (ev) {
  var d = ev.data;
  if (!d || d.type !== 'vps-hints') return;
  var W = window.innerWidth, H = window.innerHeight;
  var r = d.rect, x1 = r.x * W / 100, y1 = r.y * H / 100, x2 = x1 + r.w * W / 100, y2 = y1 + r.h * H / 100;
  var cands = [];
  var nodes = document.body.querySelectorAll('button,a,input,select,textarea,label,h1,h2,h3,h4,p,li,img,span,strong,small');
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i], b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    if (cx < x1 || cx > x2 || cy < y1 || cy > y2) continue;
    var tagName = el.tagName.toLowerCase();
    var prio = /^(button|a|input|select|textarea)$/.test(tagName) ? 0 : /^h[1-4]$/.test(tagName) ? 1 : 2;
    if (prio === 2 && el.closest('button,a,label')) continue;
    var text = (el.innerText || el.value || el.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
    var tag = tagName + (el.id ? '#' + el.id : (el.classList[0] ? '.' + el.classList[0] : ''));
    cands.push({ prio: prio, text: text, hint: text ? tag + ' "' + text + '"' : tag });
  }
  cands.sort(function (a, b) { return a.prio - b.prio; });
  var out = [], seen = [];
  for (var k = 0; k < cands.length && out.length < 8; k++) {
    var c = cands[k];
    if (out.indexOf(c.hint) !== -1 || (c.text && seen.indexOf(c.text) !== -1)) continue;
    out.push(c.hint);
    if (c.text) seen.push(c.text);
  }
  parent.postMessage({ type: 'vps-hints-result', id: d.id, hints: out }, '*');
});
</script>`;
  return html.includes('</body>') ? html.replace('</body>', `${script}\n</body>`) : `${html}${script}`;
}

export function requestElementHints(iframe: HTMLIFrameElement, rect: Rect): Promise<string[]> {
  const id = `h-${Date.now()}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve([]);
    }, 1200);
    const onMessage = (ev: MessageEvent): void => {
      const d = ev.data as { type?: string; id?: string; hints?: string[] } | null;
      if (!d || d.type !== 'vps-hints-result' || d.id !== id) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(d.hints ?? []);
    };
    window.addEventListener('message', onMessage);
    iframe.contentWindow?.postMessage({ type: 'vps-hints', id, rect }, '*');
  });
}
