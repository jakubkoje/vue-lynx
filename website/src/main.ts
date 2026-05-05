import './style.css';

const docs = import.meta.glob<string>('../docs/**/*.{md,mdx}', {
  eager: true,
  import: 'default',
  query: '?raw',
});

const docEntries = Object.entries(docs)
  .map(([file, source]) => ({
    file,
    title: titleFromSource(file, source),
    source,
  }))
  .sort((a, b) => a.file.localeCompare(b.file));

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('Missing app root');
}

const initial = docEntries.find(entry => entry.file.endsWith('/docs/index.mdx'))
  ?? docEntries[0];

app.innerHTML = `
  <aside class="sidebar">
    <a class="brand" href="#${initial?.file ?? ''}">Vue Lynx</a>
    <nav>
      ${docEntries.map(entry => `
        <a href="#${entry.file}" data-doc-link="${entry.file}">
          ${escapeHtml(entry.title)}
        </a>
      `).join('')}
    </nav>
  </aside>
  <main class="content">
    <article id="doc"></article>
  </main>
`;

const docRoot = document.querySelector<HTMLElement>('#doc');

function renderCurrentDoc(): void {
  if (!docRoot) return;
  const hash = decodeURIComponent(location.hash.slice(1));
  const current = docEntries.find(entry => entry.file === hash) ?? initial;
  if (!current) return;
  docRoot.innerHTML = renderMarkdown(current.source);
  document.querySelectorAll('[data-doc-link]').forEach(link => {
    link.classList.toggle(
      'active',
      link.getAttribute('data-doc-link') === current.file,
    );
  });
}

window.addEventListener('hashchange', renderCurrentDoc);
if (!location.hash && initial) {
  history.replaceState(null, '', `#${initial.file}`);
}
renderCurrentDoc();

function titleFromSource(file: string, source: string): string {
  const heading = /^#\s+(.+)$/m.exec(source)?.[1];
  if (heading) return stripInlineMarkup(heading);
  return file
    .replace('../docs/', '')
    .replace(/\.(md|mdx)$/, '')
    .split('/')
    .map(part => part.replace(/-/g, ' '))
    .join(' / ');
}

function renderMarkdown(source: string): string {
  const body = source.replace(/^---[\s\S]*?---\s*/m, '');
  const html = body
    .replace(/^###\s+(.+)$/gm, '<h3>$1</h3>')
    .replace(/^##\s+(.+)$/gm, '<h2>$1</h2>')
    .replace(/^#\s+(.+)$/gm, '<h1>$1</h1>')
    .replace(/```([\s\S]*?)```/g, (_, code) =>
      `<pre><code>${escapeHtml(code.trim())}</code></pre>`
    )
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .split(/\n{2,}/)
    .map(block => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^<h[1-3]|^<pre|^<ul|^<ol/.test(trimmed)) return trimmed;
      if (trimmed.startsWith('- ')) {
        return `<ul>${trimmed
          .split('\n')
          .map(item => `<li>${item.replace(/^-\s+/, '')}</li>`)
          .join('')}</ul>`;
      }
      return `<p>${trimmed.replace(/\n/g, '<br />')}</p>`;
    })
    .join('\n');

  return html;
}

function stripInlineMarkup(value: string): string {
  return value
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
