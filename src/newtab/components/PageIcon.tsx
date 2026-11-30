import { useState } from 'react';
import { isHttpUrl } from '../../core/urlUtils';

function iconSource(url: string, version?: number): string | undefined {
  if (!isHttpUrl(url)) return;
  const source = new URL(chrome.runtime.getURL('/_favicon/'));
  source.searchParams.set('pageUrl', url);
  source.searchParams.set('size', '32');
  // A tab can get its cached favicon after its URL and title are already visible.
  if (version !== undefined) source.searchParams.set('v', String(version));
  return source.href;
}

export function PageIcon({ url, version }: { url: string; version?: number }) {
  const src = iconSource(url, version);
  const [failedSource, setFailedSource] = useState<string>();
  return (
    <span className="page-icon" aria-hidden="true">
      {src && src !== failedSource
        ? <img src={src} alt="" onError={() => setFailedSource(src)} />
        : <span className="page-icon-placeholder" />}
    </span>
  );
}
