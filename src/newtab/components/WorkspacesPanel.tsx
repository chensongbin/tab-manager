import { useId, useRef, useState, type DragEvent } from 'react';
import type { LinkRef, ProjectView, SavedLink, SaveTarget, Snapshot, TabInfo } from '../../shared/types';
import { addressBadge, displayAddress, isHttpUrl } from '../../core/urlUtils';
import { countLabel } from '../text';
import { PageIcon } from './PageIcon';

interface LinkRowHandlers {
  onOpen: (ref: LinkRef) => void;
  onRemove: (ref: LinkRef) => void;
  onClose: (tab: TabInfo) => void;
}

function pageTitle(title: string, url: string) {
  const label = title?.trim();
  return label && label !== url && !isHttpUrl(label) && label !== addressBadge(url)
    ? label : displayAddress(url).host || 'Untitled page';
}

const favoriteDragType = 'application/x-tab-manager-favorite';
const workspaceDragType = 'application/x-tab-manager-workspace';
type DropSide = 'before' | 'after';
type MoveItem = (sourceId: string, targetId: string, side: DropSide) => void;

function dropSide(event: DragEvent<HTMLElement>): DropSide {
  const row = event.currentTarget.getBoundingClientRect();
  return event.clientY < row.top + row.height / 2 ? 'before' : 'after';
}

function useReorderDrag(type: string, move: MoveItem) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; side: DropSide } | null>(null);
  function clear() {
    setDraggedId(null);
    setTarget(null);
  }
  return {
    draggedId,
    target,
    clear,
    start(event: DragEvent<HTMLElement>, id: string) {
      event.dataTransfer.setData(type, id);
      event.dataTransfer.effectAllowed = 'move';
      setDraggedId(id);
    },
    over(event: DragEvent<HTMLElement>, id: string) {
      if (!draggedId || draggedId === id || !event.dataTransfer.types.includes(type)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const side = dropSide(event);
      setTarget((current) => current?.id === id && current.side === side ? current : { id, side });
    },
    leave(event: DragEvent<HTMLElement>, id: string) {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
        setTarget((current) => current?.id === id ? null : current);
      }
    },
    drop(event: DragEvent<HTMLElement>, id: string) {
      if (!draggedId || event.dataTransfer.getData(type) !== draggedId) return;
      event.preventDefault();
      event.stopPropagation();
      move(draggedId, id, dropSide(event));
      clear();
    },
  };
}

function WorkspaceLinks({ projectId, links, activeTabs, faviconVersions, onOpen, onRemove, onClose, onReorder }: LinkRowHandlers & {
  projectId: string;
  links: SavedLink[];
  activeTabs: Record<string, TabInfo>;
  faviconVersions: Map<string, number>;
  onReorder: (linkIds: string[]) => void;
}) {
  const rows = links;
  const sortable = rows.length > 1;
  const openStateId = useId();
  const drag = useReorderDrag(favoriteDragType, move);

  function move(sourceId: string, targetId: string, side: DropSide) {
    const ids = rows.map((link) => link.id);
    const sourceIndex = ids.indexOf(sourceId);
    if (sourceIndex < 0 || sourceId === targetId) return;
    ids.splice(sourceIndex, 1);
    const targetIndex = ids.indexOf(targetId);
    if (targetIndex < 0) return;
    const insertAt = targetIndex + (side === 'after' ? 1 : 0);
    if (insertAt === sourceIndex) return;
    ids.splice(insertAt, 0, sourceId);
    onReorder(ids);
  }

  return (
    <div className="proj-links">
      <span id={openStateId} hidden>Open in Chrome</span>
      {rows.length === 0 && <div className="empty">Drop tabs here or use Add to workspace.</div>}
      {rows.map((link, index) => {
        const linkRef = { kind: 'project', projectId, linkId: link.id } as const;
        const title = pageTitle(link.title, link.url);
        const tab = activeTabs[link.id];
        return (
          <div
            key={link.id}
            className="link-row favorite-row"
            title={`${title}\n${link.url}`}
            draggable={sortable}
            data-open={!!tab || undefined}
            data-dragging={drag.draggedId === link.id || undefined}
            data-drop-side={drag.target?.id === link.id ? drag.target.side : undefined}
            onDragStart={(event) => drag.start(event, link.id)}
            onDragOver={(event) => drag.over(event, link.id)}
            onDragLeave={(event) => drag.leave(event, link.id)}
            onDrop={(event) => drag.drop(event, link.id)}
            onDragEnd={drag.clear}
          >
            {sortable && <span className="favorite-grip" aria-hidden="true" title="Drag to reorder" />}
            <button
              className="tab-open"
              type="button"
              aria-keyshortcuts={sortable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
              aria-describedby={tab ? openStateId : undefined}
              onClick={() => onOpen(linkRef)}
              onKeyDown={(event) => {
                if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
                const up = event.key === 'ArrowUp';
                const target = rows[index + (up ? -1 : 1)];
                if (!target) return;
                event.preventDefault();
                if (!event.repeat) move(link.id, target.id, up ? 'before' : 'after');
              }}
            >
              <PageIcon url={link.url} version={faviconVersions.get(link.url)} />
              <span className="tab-title">{title}</span>
              {tab && <span className="workspace-open-dot" title="Open in Chrome" aria-hidden="true" />}
            </button>
            <button className="small ghost workspace-remove" type="button" onClick={() => onRemove(linkRef)}
              title="Remove from workspace" aria-label={`Remove ${title}`}>
              Remove
            </button>
            <button className="icon-button tab-action tab-close" type="button" disabled={!tab}
              onClick={tab ? () => onClose(tab) : undefined}
              title="Close tab in Chrome" aria-label={`Close ${title}`}>
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}

interface Props {
  snapshot: Snapshot;
  faviconVersions: Map<string, number>;
  handlers: {
    onOpen: LinkRowHandlers['onOpen'];
    onRemoveLink: LinkRowHandlers['onRemove'];
    onCloseTab: LinkRowHandlers['onClose'];
    onReorderFavorites: (projectId: string, linkIds: string[]) => void;
    onMoveWorkspace: MoveItem;
    onDropTabs: (target: SaveTarget, tabs: { tabId: number; url: string }[]) => void;
    onCreate: () => void;
    onRename: (workspace: ProjectView) => void;
    onDelete: (workspace: ProjectView) => void;
    onOpenWorkspace: (id: string, inNewWindow: boolean) => Promise<void>;
    onCloseWorkspace: (id: string) => Promise<void>;
  };
}

const openTabDragType = 'application/x-tab-ids';

function useTabDrop(onDropTabs: (tabs: { tabId: number; url: string }[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes(openTabDragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setOver(false);
      },
      onDrop(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes(openTabDragType)) return;
        setOver(false);
        event.preventDefault();
        try {
          const data = JSON.parse(event.dataTransfer.getData(openTabDragType));
          if (Array.isArray(data)) {
            const tabs = data.filter((tab) => Number.isInteger(tab?.tabId) && typeof tab?.url === 'string');
            if (tabs.length) onDropTabs(tabs);
          }
        } catch {
          // Other drag sources cannot add entries through this target.
        }
      },
    },
  };
}

function WorkspaceCard({ workspace, defaultExpanded, previousId, nextId, sorting, handlers, faviconVersions }: {
  workspace: ProjectView;
  defaultExpanded: boolean;
  previousId?: string;
  nextId?: string;
  sorting: ReturnType<typeof useReorderDrag>;
  handlers: Props['handlers'];
  faviconVersions: Props['faviconVersions'];
}) {
  const [expandedOverride, setExpandedOverride] = useState<boolean>();
  const [previewSide, setPreviewSide] = useState<'above' | 'below'>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const linksId = useId();
  const menuId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);
  const { id, name, color, favorites, activeTabs, opening } = workspace;
  const drop = useTabDrop((tabs) => handlers.onDropTabs({ kind: 'project', projectId: id }, tabs));
  const openCount = Object.keys(activeTabs).length;
  const expanded = expandedOverride ?? defaultExpanded;
  const preview = !expanded && !menuOpen && !sorting.draggedId ? previewSide : undefined;
  const sortable = !!(previousId || nextId);

  function closeMenu() {
    menuButton.current?.focus();
    setMenuOpen(false);
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={name}
      className={'card proj-card workspace-card' + (drop.over ? ' drop-target' : '')}
      data-workspace-color={color}
      data-dragging={sorting.draggedId === id || undefined}
      data-drop-side={sorting.target?.id === id ? sorting.target.side : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse' || expanded || sorting.draggedId) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const spaceBelow = window.innerHeight - bounds.bottom;
        setPreviewSide(spaceBelow < 220 && bounds.top > spaceBelow ? 'above' : 'below');
      }}
      onPointerLeave={() => setPreviewSide(undefined)}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(workspaceDragType)) sorting.over(event, id);
        else drop.handlers.onDragOver(event);
      }}
      onDragLeave={(event) => {
        sorting.leave(event, id);
        drop.handlers.onDragLeave(event);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.types.includes(workspaceDragType)) sorting.drop(event, id);
        else drop.handlers.onDrop(event);
      }}
    >
      <div className="proj-head workspace-head">
        {sortable && (
          <span
            className="favorite-grip workspace-grip"
            aria-hidden="true"
            title="Drag to reorder workspace"
            draggable
            onDragStart={(event) => {
              setPreviewSide(undefined);
              sorting.start(event, id);
            }}
            onDragEnd={sorting.clear}
          />
        )}
        <h3 className="name">
          <button
            type="button"
            className="ghost workspace-disclosure"
            aria-expanded={expanded || !!preview}
            data-expanded={expanded || undefined}
            aria-controls={linksId}
            aria-keyshortcuts={sortable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
            onClick={() => {
              setPreviewSide(undefined);
              setExpandedOverride(!expanded);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && preview) {
                event.preventDefault();
                setPreviewSide(undefined);
              }
              if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              const up = event.key === 'ArrowUp';
              const target = up ? previousId : nextId;
              if (!target) return;
              event.preventDefault();
              if (!event.repeat) handlers.onMoveWorkspace(id, target, up ? 'before' : 'after');
            }}
            title={name}
          >
            <span className="workspace-chevron" aria-hidden="true" />
            <span className="workspace-name">{name}</span>
          </button>
        </h3>
        <span className="card-count">{countLabel(favorites.length, 'tab')}</span>
        <button
          type="button" className="small primary workspace-open" disabled={busy || !favorites.length}
          onClick={() => void perform(() => handlers.onOpenWorkspace(id, false))}
        >
          Open workspace
        </button>
        <div
          className="workspace-options"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menuOpen) {
              event.preventDefault();
              closeMenu();
            }
          }}
        >
          <button
            ref={menuButton}
            type="button"
            className="icon-button"
            aria-label={`Actions for ${name}`}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => {
              setPreviewSide(undefined);
              setMenuOpen((current) => !current);
            }}
          >⋯</button>
          {menuOpen && (
            <div className="menu-pop workspace-menu" id={menuId}>
              <button type="button" disabled={busy || !favorites.length} onClick={() => {
                closeMenu();
                void perform(() => handlers.onOpenWorkspace(id, true));
              }}>Open in new window</button>
              {(openCount > 0 || opening) && (
                <button type="button" disabled={busy} onClick={() => {
                  closeMenu();
                  void perform(() => handlers.onCloseWorkspace(id));
                }}>Close workspace</button>
              )}
              <button type="button" onClick={() => { closeMenu(); handlers.onRename(workspace); }}>Rename</button>
              <button type="button" className="danger" onClick={() => { closeMenu(); handlers.onDelete(workspace); }}>Delete workspace</button>
            </div>
          )}
        </div>
      </div>
      {opening && <div className="workspace-retry" role="status">Opening incomplete. Use Open workspace to retry.</div>}
      <div id={linksId} hidden={!expanded && !preview} data-workspace-preview={preview}>
        <WorkspaceLinks
          projectId={id}
          links={favorites}
          activeTabs={activeTabs}
          faviconVersions={faviconVersions}
          onOpen={handlers.onOpen}
          onRemove={handlers.onRemoveLink}
          onClose={handlers.onCloseTab}
          onReorder={(ids) => handlers.onReorderFavorites(id, ids)}
        />
      </div>
    </section>
  );
}

export function WorkspacesPanel({ snapshot, handlers, faviconVersions }: Props) {
  const sorting = useReorderDrag(workspaceDragType, handlers.onMoveWorkspace);

  return (
    <section className="panel-right" aria-labelledby="workspaces-heading">
      <div className="panel-head">
        <h2 id="workspaces-heading">Workspaces</h2>
        <button type="button" className="primary small" onClick={handlers.onCreate}>+ New workspace</button>
      </div>
      {!snapshot.projects.length && <div className="empty">Create a workspace to open a set of tabs together.</div>}
      {snapshot.projects.map((workspace, index) => (
        <WorkspaceCard
          key={workspace.id}
          workspace={workspace}
          defaultExpanded={index < 3}
          previousId={snapshot.projects[index - 1]?.id}
          nextId={snapshot.projects[index + 1]?.id}
          sorting={sorting}
          handlers={handlers}
          faviconVersions={faviconVersions}
        />
      ))}
    </section>
  );
}
