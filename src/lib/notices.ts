/**
 * Zerlegt THIRD_PARTY_NOTICES.md in einzelne Pakete. Das Format der Datei ist fest:
 *
 *   ## <name> <version>
 *   Lizenz: <lizenz>
 *   Quelle: <url>
 *   ```
 *   <lizenztext>
 *   ```
 *
 * Kein Markdown-Renderer: Aufgeteilt wird an den Überschriften „## “.
 */
export interface NoticePackage {
  name: string;
  version: string;
  license: string;
  text: string;
}

export function parseNotices(markdown: string): NoticePackage[] {
  const sections = markdown.replace(/\r\n/g, '\n').split(/^## /m).slice(1);
  return sections.map((section) => {
    const [heading, ...rest] = section.split('\n');
    const body = rest.join('\n');
    const head = /^(.*\S)\s+(\S+)$/.exec(heading.trim());
    const fence = /```[^\n]*\n([\s\S]*?)\n```/.exec(body);
    return {
      name: head ? head[1] : heading.trim(),
      version: head ? head[2] : '',
      license: /^Lizenz:\s*(.+)$/m.exec(body)?.[1].trim() ?? '',
      text: fence ? fence[1] : body.replace(/^---\s*$/gm, '').trim(),
    };
  });
}
