export interface CopyDashboardOptions {
  scale?: number;
  backgroundColor?: string;
  headerTitle?: string;
  headerSubtitle?: string;
}

export interface CopyDashboardResult {
  success: boolean;
  blob?: Blob;
  dataUrl?: string;
  error?: string;
}

// Cache inlined same-origin stylesheet CSS (including base64 @font-face) per theme/origin
let cachedInlinedCss: { origin: string; sheetCount: number; css: string } | null = null;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

async function getInlinedDocumentCss(): Promise<string> {
  const origin = window.location.origin;
  const sheetCount = document.styleSheets.length;
  if (cachedInlinedCss && cachedInlinedCss.origin === origin && cachedInlinedCss.sheetCount === sheetCount) {
    return cachedInlinedCss.css;
  }

  const cssParts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules || []);
      for (const rule of rules) {
        cssParts.push(rule.cssText);
      }
    } catch {
      if (sheet.href && sheet.href.startsWith(origin)) {
        try {
          const text = await fetch(sheet.href).then((r) => (r.ok ? r.text() : ''));
          if (text) cssParts.push(text);
        } catch {
          // ignore inaccessible sheet
        }
      }
    }
  }

  let allCss = cssParts.join('\n');

  // Inline same-origin font / background url(...) assets as data URIs so <foreignObject> never taints canvas
  const rawUrls = Array.from(
    new Set(Array.from(allCss.matchAll(/url\((["']?)([^)"']+)\1\)/g)).map((m) => m[2]))
  );

  await Promise.all(
    rawUrls.map(async (rawUrl) => {
      if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('#')) return;
      try {
        const absUrl = new URL(rawUrl, origin).href;
        if (!absUrl.startsWith(origin)) {
          allCss = allCss.split(rawUrl).join('');
          return;
        }
        const res = await fetch(absUrl);
        if (!res.ok) return;
        const dataUri = await blobToDataUrl(await res.blob());
        if (dataUri) {
          allCss = allCss.split(rawUrl).join(dataUri);
        }
      } catch {
        // leave or strip broken asset safely
      }
    })
  );

  cachedInlinedCss = { origin, sheetCount, css: allCss };
  return allCss;
}

function buildInjectedHeaderElement(
  doc: Document,
  title: string,
  subtitle: string | undefined,
  palette: {
    surface: string;
    border: string;
    cardShadow: string;
    text: string;
    textMuted: string;
    accentBg: string;
    accentText: string;
    accentLabel: string;
    cardRadius: string;
  },
  useCssVars: boolean
): HTMLElement {
  const header = doc.createElement('div');
  header.style.padding = '18px 24px';
  header.style.background = useCssVars ? 'var(--neu-surface)' : palette.surface;
  header.style.border = `1px solid ${useCssVars ? 'var(--neu-border)' : palette.border}`;
  header.style.marginBottom = '20px';
  header.style.borderRadius = palette.cardRadius;
  header.style.display = 'flex';
  header.style.justifyContent = 'space-between';
  header.style.alignItems = 'center';
  header.style.boxShadow = useCssVars ? 'var(--neu-shadow-raised)' : palette.cardShadow;

  const nowStr = new Date().toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const textColor = useCssVars ? 'var(--neu-text)' : palette.text;
  const mutedColor = useCssVars ? 'var(--neu-text-muted)' : palette.textMuted;

  header.innerHTML = `
    <div style="display: flex; align-items: center; gap: 14px;">
      <div style="width: 44px; height: 44px; border-radius: 14px; background: ${palette.accentBg}; color: ${palette.accentText}; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 16px;">
        SP
      </div>
      <div>
        <div style="font-size: 10px; font-weight: 700; color: ${palette.accentLabel}; letter-spacing: 0.06em; text-transform: uppercase;">
          PT STEEL PIPE INDUSTRY OF INDONESIA TBK
        </div>
        <div style="font-size: 18px; font-weight: 800; color: ${textColor}; margin-top: 2px;">
          ${title}
        </div>
        ${
          subtitle
            ? `<div style="font-size: 11.5px; font-weight: 500; color: ${mutedColor}; margin-top: 2px;">${subtitle}</div>`
            : ''
        }
      </div>
    </div>
    <div style="text-align: right; font-size: 10px; color: ${mutedColor}; font-weight: 500;">
      <div style="text-transform: uppercase; letter-spacing: 0.05em;">Waktu Salin</div>
      <div style="font-weight: 700; color: ${textColor}; font-size: 12px; margin-top: 2px;">${nowStr}</div>
    </div>
  `;
  return header;
}

function getCapturePalette(isDark: boolean, isFlux: boolean) {
  if (isFlux) {
    return isDark
      ? {
          bg: '#0d1412',
          surface: '#141e1b',
          insetBg: '#1a2622',
          border: '#22332d',
          borderSubtle: '#243630',
          bevelTop: '#243630',
          bevelBottom: '#243630',
          cardShadow: '0 1px 2px rgba(0, 0, 0, 0.25), 0 12px 28px -16px rgba(0, 0, 0, 0.55)',
          smShadow: '0 1px 2px rgba(0, 0, 0, 0.28)',
          text: '#eef5f1',
          textMuted: '#82998f',
          grid: 'rgba(255, 255, 255, 0.06)',
          accentBg: '#8ee254',
          accentText: '#0b1b15',
          accentLabel: '#8ee254',
          cardRadius: '24px',
        }
      : {
          bg: '#f5f6f3',
          surface: '#ffffff',
          insetBg: '#eff1ec',
          border: '#e6eae3',
          borderSubtle: '#e9ede7',
          bevelTop: '#e6eae3',
          bevelBottom: '#e6eae3',
          cardShadow: '0 1px 2px rgba(17, 38, 33, 0.03), 0 10px 26px -16px rgba(17, 38, 33, 0.11)',
          smShadow: '0 1px 2px rgba(17, 38, 33, 0.05)',
          text: '#111b17',
          textMuted: '#67766f',
          grid: 'rgba(24, 68, 60, 0.08)',
          accentBg: '#18443c',
          accentText: '#95e85a',
          accentLabel: '#18443c',
          cardRadius: '24px',
        };
  }

  return isDark
    ? {
        bg: '#1c2028',
        surface: '#212630',
        insetBg: '#181c23',
        border: 'rgba(255, 255, 255, 0.06)',
        borderSubtle: 'rgba(255, 255, 255, 0.08)',
        bevelTop: 'rgba(0, 0, 0, 0.42)',
        bevelBottom: 'rgba(255, 255, 255, 0.06)',
        cardShadow: '8px 8px 18px #11141a, -6px -6px 16px #2a3140',
        smShadow: '4px 4px 10px #11141a, -3px -3px 8px #2b3242',
        text: '#eef3fb',
        textMuted: '#93a2bc',
        grid: 'rgba(255, 255, 255, 0.07)',
        accentBg: 'linear-gradient(135deg, #3b82f6, #2563eb)',
        accentText: '#ffffff',
        accentLabel: '#60a5fa',
        cardRadius: '20px',
      }
    : {
        bg: '#e6ecf4',
        surface: '#eaf0f7',
        insetBg: '#dee5ef',
        border: 'rgba(255, 255, 255, 0.7)',
        borderSubtle: 'rgba(148, 163, 184, 0.22)',
        bevelTop: 'rgba(148, 163, 184, 0.28)',
        bevelBottom: 'rgba(255, 255, 255, 0.78)',
        cardShadow: '8px 8px 18px #c1cbd9, -8px -8px 18px #ffffff',
        smShadow: '4px 4px 10px #c4cedc, -4px -4px 10px #ffffff',
        text: '#182132',
        textMuted: '#4e5d75',
        grid: 'rgba(148, 163, 184, 0.28)',
        accentBg: 'linear-gradient(135deg, #3b82f6, #2563eb)',
        accentText: '#ffffff',
        accentLabel: '#3b82f6',
        cardRadius: '20px',
      };
}

/**
 * Primary engine: captures via browser-native SVG <foreignObject> with inlined CSS & fonts.
 * Preserves 100% real Light/Dark Neumorphic and Flux Bento styles, fonts, gradients, and layout
 * with zero html2canvas text-truncation or bezel distortion.
 */
async function captureWithForeignObject(
  element: HTMLElement,
  options: CopyDashboardOptions,
  isDark: boolean,
  isFlux: boolean,
  targetWidth: number,
  requestedScale: number
): Promise<HTMLCanvasElement> {
  const allCss = await getInlinedDocumentCss();
  const palette = getCapturePalette(isDark, isFlux);
  const bg = options.backgroundColor ?? palette.bg;

  const sandbox = document.createElement('div');
  sandbox.style.position = 'fixed';
  sandbox.style.left = '-99999px';
  sandbox.style.top = '0';
  sandbox.style.width = `${targetWidth}px`;
  sandbox.style.zIndex = '-1';
  sandbox.style.pointerEvents = 'none';
  document.body.appendChild(sandbox);

  try {
    const clone = element.cloneNode(true) as HTMLElement;

    // Preserve form field values
    const origInputs = element.querySelectorAll('input, textarea, select');
    const cloneInputs = clone.querySelectorAll('input, textarea, select');
    origInputs.forEach((inp, idx) => {
      const targetInp = cloneInputs[idx];
      if (!targetInp) return;
      if (inp instanceof HTMLInputElement || inp instanceof HTMLTextAreaElement) {
        (targetInp as HTMLInputElement | HTMLTextAreaElement).value = inp.value;
        targetInp.setAttribute('value', inp.value);
      } else if (inp instanceof HTMLSelectElement && targetInp instanceof HTMLSelectElement) {
        targetInp.selectedIndex = inp.selectedIndex;
      }
    });

    // Freeze canvas elements as data URLs
    const origCanvases = element.querySelectorAll('canvas');
    const cloneCanvases = clone.querySelectorAll('canvas');
    origCanvases.forEach((origCanvas, idx) => {
      const cloneCanvas = cloneCanvases[idx];
      if (!cloneCanvas || !cloneCanvas.parentNode) return;
      try {
        const img = document.createElement('img');
        img.src = origCanvas.toDataURL('image/png');
        img.className = cloneCanvas.className;
        img.setAttribute('style', cloneCanvas.getAttribute('style') || '');
        cloneCanvas.parentNode.replaceChild(img, cloneCanvas);
      } catch {
        // ignore unreadable canvas
      }
    });

    // Inline any <img> URLs so SVG serialization stays same-origin clean
    const cloneImgs = Array.from(clone.querySelectorAll('img'));
    await Promise.all(
      cloneImgs.map(async (img) => {
        const src = img.getAttribute('src');
        if (!src || src.startsWith('data:') || src.startsWith('blob:')) return;
        try {
          const absUrl = new URL(src, window.location.origin).href;
          if (!absUrl.startsWith(window.location.origin)) return;
          const res = await fetch(absUrl);
          if (res.ok) {
            const dataUri = await blobToDataUrl(await res.blob());
            if (dataUri) img.src = dataUri;
          }
        } catch {
          // leave untouched
        }
      })
    );

    // Enforce desktop capture dimensions with generous padding so outer shadows never clip
    clone.style.width = `${targetWidth}px`;
    clone.style.maxWidth = `${targetWidth}px`;
    clone.style.minWidth = `${targetWidth}px`;
    clone.style.padding = '32px 36px';
    clone.style.backgroundColor = bg;
    clone.style.boxSizing = 'border-box';
    clone.style.margin = '0';

    // Ensure motion/animated nodes are fully opaque and settled
    clone.querySelectorAll<HTMLElement>('*').forEach((node) => {
      if (node.style.opacity && Number(node.style.opacity) === 0) {
        node.style.opacity = '1';
      }
    });

    // Remove interactive UI elements that don't belong in a static export (scripts / toolbars / floating chatbots)
    clone.querySelectorAll('script, [data-capture-ignore="true"]').forEach((el) => el.remove());

    if (options.headerTitle) {
      const hasHeroHeader = clone.querySelector('[data-purpose="dashboard-hero-header"]');
      if (!hasHeroHeader) {
        const header = buildInjectedHeaderElement(
          document,
          options.headerTitle,
          options.headerSubtitle,
          palette,
          true
        );
        clone.insertBefore(header, clone.firstChild);
      }
    }

    // Wrap inside <html data-theme="..." data-ui="..." class="..."><body class="..."><main> so every selector
    // in globals.css (including `html.dark main ...`, `html[data-ui="flux"]`, `:root`, `body`, and next/font classes) matches 100%.
    const htmlRoot = document.createElement('html');
    htmlRoot.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    htmlRoot.className = document.documentElement.className;
    htmlRoot.setAttribute('data-theme', isDark ? 'dark' : 'light');
    htmlRoot.setAttribute('data-ui', isFlux ? 'flux' : 'neu');

    const rootComputed = window.getComputedStyle(document.documentElement);
    const fontJakarta = rootComputed.getPropertyValue('--font-jakarta');
    const fontMono = rootComputed.getPropertyValue('--font-roboto-mono');
    if (fontJakarta) htmlRoot.style.setProperty('--font-jakarta', fontJakarta);
    if (fontMono) htmlRoot.style.setProperty('--font-roboto-mono', fontMono);

    const bodyEl = document.createElement('body');
    bodyEl.className = document.body.className;
    bodyEl.style.margin = '0';
    bodyEl.style.padding = '0';
    bodyEl.style.minHeight = 'auto';
    bodyEl.style.width = `${targetWidth}px`;
    bodyEl.style.backgroundColor = bg;

    const mainEl = document.createElement('main');
    mainEl.style.margin = '0';
    mainEl.style.padding = '0';
    mainEl.style.width = `${targetWidth}px`;
    mainEl.appendChild(clone);
    bodyEl.appendChild(mainEl);
    htmlRoot.appendChild(bodyEl);

    sandbox.appendChild(htmlRoot);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    // Size every Recharts wrapper & SVG explicitly to its laid-out ResponsiveContainer pixel width
    // (ResponsiveContainer wraps charts inside a 0x0 spacer div, so percentage widths collapse to 0px).
    const origRecharts = element.querySelectorAll('.recharts-surface');
    const cloneRecharts = clone.querySelectorAll<SVGSVGElement>('.recharts-wrapper svg.recharts-surface');
    cloneRecharts.forEach((svg, idx) => {
      const container = svg.closest('.recharts-responsive-container') as HTMLElement | null;
      const containerWidth = container ? Math.round(container.getBoundingClientRect().width) : 0;
      const origSvg = origRecharts[idx];
      const wAttr = origSvg?.getAttribute('width');
      const hAttr = origSvg?.getAttribute('height');
      const wNum = wAttr ? parseFloat(wAttr) : 0;
      const hNum = hAttr ? parseFloat(hAttr) : 0;
      if (wNum > 0 && hNum > 0 && !svg.getAttribute('viewBox')) {
        svg.setAttribute('viewBox', `0 0 ${wNum} ${hNum}`);
      }
      if (containerWidth > 0) {
        const wrapper = svg.closest('.recharts-wrapper') as HTMLElement | null;
        if (wrapper) {
          wrapper.style.width = `${containerWidth}px`;
        }
        svg.setAttribute('width', String(containerWidth));
        svg.style.width = `${containerWidth}px`;
      }
    });

    const rect = clone.getBoundingClientRect();
    const height = Math.max(200, Math.ceil(rect.height));
    bodyEl.style.height = `${height}px`;
    htmlRoot.style.height = `${height}px`;

    const serializedXhtml = new XMLSerializer().serializeToString(htmlRoot);
    const safeCss = allCss.replace(/\]\]>/g, ']]&gt;');

    const svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="${targetWidth}" height="${height}" viewBox="0 0 ${targetWidth} ${height}">
      <style><![CDATA[\n${safeCss}\n]]></style>
      <foreignObject x="0" y="0" width="100%" height="100%">${serializedXhtml}</foreignObject>
    </svg>`;

    const dataUrlSvg = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;

    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG foreignObject render error'));
      img.src = dataUrlSvg;
    });

    // Respect high-res 2x without exceeding WebKit/Safari canvas memory limits (~28M px safe ceiling)
    const maxSafePixels = 28_000_000;
    let effectiveScale = requestedScale;
    if (targetWidth * effectiveScale * (height * effectiveScale) > maxSafePixels) {
      effectiveScale = Math.max(1.25, Math.sqrt(maxSafePixels / (targetWidth * height)));
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(targetWidth * effectiveScale);
    canvas.height = Math.round(height * effectiveScale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(effectiveScale, effectiveScale);
    ctx.drawImage(img, 0, 0, targetWidth, height);

    // Ensure canvas is exportable (throws SecurityError if browser considers it tainted)
    canvas.toDataURL('image/png');
    return canvas;
  } finally {
    sandbox.remove();
  }
}

/**
 * Fallback engine: html2canvas-pro with authentic Light/Dark dual-shadow Neumorphism,
 * soft recessed wells, preserved search icons, and untruncated label rendering.
 */
async function captureWithHtml2Canvas(
  element: HTMLElement,
  options: CopyDashboardOptions,
  isDark: boolean,
  isFlux: boolean,
  targetWidth: number,
  scale: number
): Promise<HTMLCanvasElement> {
  const html2canvas = (await import('html2canvas-pro')).default;
  const palette = getCapturePalette(isDark, isFlux);
  const backgroundColor = options.backgroundColor ?? palette.bg;

  return html2canvas(element, {
    scale,
    backgroundColor,
    useCORS: true,
    logging: false,
    scrollX: 0,
    scrollY: -window.scrollY,
    windowWidth: Math.max(targetWidth, document.documentElement.offsetWidth),
    imageSmoothing: true,
    imageSmoothingQuality: 'high',
    onclone: (clonedDoc, clonedElement) => {
      clonedDoc.documentElement.dataset.theme = isDark ? 'dark' : 'light';
      clonedDoc.documentElement.dataset.ui = isFlux ? 'flux' : 'neu';
      if (isDark) {
        clonedDoc.documentElement.classList.add('dark');
      } else {
        clonedDoc.documentElement.classList.remove('dark');
      }

      clonedElement.querySelectorAll('[data-capture-ignore="true"]').forEach((el) => el.remove());

      clonedElement.style.width = `${targetWidth}px`;
      clonedElement.style.maxWidth = `${targetWidth}px`;
      clonedElement.style.minWidth = `${targetWidth}px`;
      clonedElement.style.padding = '32px 36px';
      clonedElement.style.backgroundColor = palette.bg;
      clonedElement.style.boxSizing = 'border-box';

      const styleTag = clonedDoc.createElement('style');
      styleTag.textContent = `
        *, *::before, *::after {
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
        }

        /* Extruded / Bento cards: keep active theme styling without clobbering Flux hero wrapper */
        .neu-card:not([data-purpose="dashboard-hero-header"]),
        .glass-card,
        .mb-card {
          background: ${palette.surface} !important;
          border: 1px solid ${palette.border} !important;
          box-shadow: ${palette.cardShadow} !important;
          ${isFlux ? 'border-radius: 1.5rem !important;' : ''}
        }

        ${
          !isFlux
            ? `[data-purpose="dashboard-hero-header"] {
          background: ${palette.surface} !important;
          border: 1px solid ${palette.border} !important;
          box-shadow: ${palette.cardShadow} !important;
        }`
            : ''
        }

        .neu-card-sm,
        .neu-icon-well,
        .neu-btn,
        .glass {
          background: ${palette.surface} !important;
          border: 1px solid ${palette.border} !important;
          box-shadow: ${palette.smShadow} !important;
        }

        /* Soft recessed wells without html2canvas inset artifacts or harsh wireframe borders */
        .neu-inset,
        .neu-inset-sm,
        .neu-icon-inset,
        .neu-input,
        .neu-chip,
        .glass-pill {
          background: ${palette.insetBg} !important;
          box-shadow: none !important;
          border: 1px solid ${palette.borderSubtle} !important;
          border-top-color: ${palette.bevelTop} !important;
          border-left-color: ${palette.bevelTop} !important;
          border-bottom-color: ${palette.bevelBottom} !important;
          border-right-color: ${palette.bevelBottom} !important;
        }

        /* Keep search icons above input surface */
        .relative > svg {
          z-index: 5 !important;
        }

        /* Prevent html2canvas premature ellipsis truncation on Work Center & SAP table labels */
        [data-purpose="work-center-card"] .truncate,
        table[aria-label="Tabel transaksi pergerakan SAP"] .truncate {
          overflow: visible !important;
          text-overflow: clip !important;
        }

        .neu-inset-sm.overflow-hidden,
        .neu-inset-sm.rounded-full.p-0\\.5 {
          padding: 0 !important;
          border: 1px solid ${palette.borderSubtle} !important;
          background: ${isFlux ? (isDark ? '#1b2824' : '#edf0ea') : isDark ? '#151922' : '#d9e1ec'} !important;
          box-shadow: none !important;
        }

        .neu-btn-primary {
          box-shadow: ${palette.smShadow} !important;
        }

        .neu-inset-sm.w-2\\.5.h-2\\.5 {
          border: none !important;
          background: transparent !important;
        }

        .recharts-cartesian-grid line,
        .recharts-cartesian-grid-horizontal line {
          stroke: ${palette.grid} !important;
          stroke-opacity: 1 !important;
        }
      `;
      clonedDoc.head.appendChild(styleTag);

      // Strip only CSS inset shadows so html2canvas doesn't draw solid bezels
      const win = clonedDoc.defaultView;
      if (win) {
        const allNodes = clonedElement.querySelectorAll<HTMLElement>('*');
        allNodes.forEach((node) => {
          const computed = win.getComputedStyle(node);
          if (computed.boxShadow && computed.boxShadow.includes('inset')) {
            node.style.boxShadow = 'none';
          }
        });
      }

      if (options.headerTitle) {
        const hasHeroHeader = clonedElement.querySelector('[data-purpose="dashboard-hero-header"]');
        if (!hasHeroHeader) {
          const header = buildInjectedHeaderElement(
            clonedDoc,
            options.headerTitle,
            options.headerSubtitle,
            palette,
            false
          );
          clonedElement.insertBefore(header, clonedElement.firstChild);
        }
      }
    },
  });
}

/**
 * Capture an HTMLElement and write it as high-fidelity PNG directly into the system clipboard.
 */
export async function copyDashboardToClipboard(
  element: HTMLElement,
  options: CopyDashboardOptions = {}
): Promise<CopyDashboardResult> {
  try {
    if (typeof window === 'undefined') {
      return { success: false, error: 'Hanya dapat dijalankan di browser' };
    }

    if (document.fonts?.ready) {
      await document.fonts.ready;
    }

    const isDark =
      document.documentElement.classList.contains('dark') ||
      document.documentElement.dataset.theme === 'dark';
    const isFlux = document.documentElement.dataset.ui === 'flux';

    const scale = options.scale ?? 2;
    const targetWidth = 1480;

    let canvas: HTMLCanvasElement;
    try {
      canvas = await captureWithForeignObject(element, options, isDark, isFlux, targetWidth, scale);
    } catch (foErr) {
      console.warn('SVG foreignObject capture fallback to html2canvas-pro:', foErr);
      canvas = await captureWithHtml2Canvas(element, options, isDark, isFlux, targetWidth, scale);
    }

    const dataUrl = canvas.toDataURL('image/png');

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/png', 1);
    });

    if (!blob) {
      return { success: false, dataUrl, error: 'Gagal membuat gambar PNG dari grafik' };
    }

    if (navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'image/png': blob,
          }),
        ]);
        return { success: true, blob, dataUrl };
      } catch (clipErr: unknown) {
        const msg = clipErr instanceof Error ? clipErr.message : 'Izin clipboard browser ditolak';
        console.warn('Direct clipboard write failed, returning image data:', clipErr);
        return {
          success: false,
          blob,
          dataUrl,
          error: msg,
        };
      }
    }

    return {
      success: false,
      blob,
      dataUrl,
      error: 'Browser tidak mendukung direct clipboard write API',
    };
  } catch (err: unknown) {
    console.error('Clipboard capture error:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses gambar dashboard',
    };
  }
}
