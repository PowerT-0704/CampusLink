import { memo, useLayoutEffect, useRef } from 'react';
import { CircleHelp, ExternalLink, FileText, LayoutDashboard, Puzzle, Settings2, Sparkles, Terminal, Wifi } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Glass } from '@samasante/liquid-glass';
import type { GlassOptics } from '@samasante/liquid-glass';

export type Tab = 'overview' | 'profiles' | 'logs' | 'settings' | 'journal';
export const tabs: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: '连接概览', icon: LayoutDashboard },
  { id: 'profiles', label: '连接方案', icon: Puzzle },
  { id: 'logs', label: '活动日志', icon: Terminal },
  { id: 'settings', label: '应用设置', icon: Settings2 },
  { id: 'journal', label: '开发日志', icon: FileText },
];

const SIDEBAR_OPTICS: Partial<GlassOptics> = { strength: 0.18, depth: 0.7, curvature: 0.2, dispersion: 0, bend: 0.5, bendWidth: 0.16, sheen: 0.55, sheenAngle: 160, frost: 10 };
// 顶栏的折射位移按镜片尺寸放大，低强度可避免下方内容被拉进玻璃。
const TOPBAR_OPTICS: Partial<GlassOptics> = { strength: 0.005, depth: 0.6, curvature: 0.15, dispersion: 0, bend: 0.5, bendWidth: 0.16, sheen: 0.55, sheenAngle: 160, frost: 10, specular: 0 };

// Windows Acrylic already blurs the backdrop. Keep the live displacement and
// draw the rim in CSS so the large chrome layers don't blur or composite a second sheen.
const ACRYLIC_SIDEBAR_OPTICS = { ...SIDEBAR_OPTICS, frost: 0, specular: 0 };
const ACRYLIC_TOPBAR_OPTICS = { ...TOPBAR_OPTICS, frost: 0 };

const SidebarGlass = memo(function SidebarGlass({ acrylic }: { acrylic: boolean }) {
  return <Glass className="lg-panel" optics={acrylic ? ACRYLIC_SIDEBAR_OPTICS : SIDEBAR_OPTICS} aria-hidden="true"><span /></Glass>;
});

export const GlassTopbar = memo(function GlassTopbar({ acrylic }: { acrylic: boolean }) {
  return <Glass className="lg-topbar" optics={acrylic ? ACRYLIC_TOPBAR_OPTICS : TOPBAR_OPTICS} aria-hidden="true"><span /></Glass>;
});

interface NavBounds { top: number; height: number }

function moveGlider(glider: HTMLElement, bounds: NavBounds, animate: boolean) {
  const top = String(bounds.top) + 'px';
  const height = String(bounds.height) + 'px';
  if (glider.style.getPropertyValue('--nav-glider-y') === top && glider.style.height === height) return;
  glider.classList.toggle('animated', animate && Boolean(glider.style.height));
  if (glider.style.height !== height) glider.style.height = height;
  glider.style.setProperty('--nav-glider-y', top);
}

interface SidebarProps {
  tab: Tab;
  liquid: boolean;
  acrylic: boolean;
  profileCount: number;
  version: string;
  onSelect: (tab: Tab) => void;
  onHelp: () => void;
}

export const Sidebar = memo(function Sidebar({ tab, liquid, acrylic, profileCount, version, onSelect, onHelp }: SidebarProps) {
  const navRef = useRef<HTMLElement>(null);
  const gliderRef = useRef<HTMLSpanElement>(null);
  const active = useRef(tab);
  const positions = useRef(new Map<Tab, NavBounds>());

  useLayoutEffect(() => {
    active.current = tab;
    const bounds = positions.current.get(tab);
    const glider = gliderRef.current;
    if (glider && bounds) moveGlider(glider, bounds, true);
  }, [tab]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const glider = gliderRef.current;
    if (!nav || !glider) return;

    const items = [...nav.querySelectorAll('button')];
    // Read all geometry before touching styles, and reuse it on tab clicks.
    function measure() {
      const bounds = items.map(item => ({ top: item.offsetTop, height: item.offsetHeight }));
      tabs.forEach((item, index) => positions.current.set(item.id, bounds[index]));
      const selected = positions.current.get(active.current);
      if (glider && selected) moveGlider(glider, selected, false);
    }
    measure();

    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    });
    observer.observe(nav);
    items.forEach(item => observer.observe(item, { box: 'border-box' }));
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [liquid]);

  const content = <>
    <div className="brand"><div className="brand-icon"><Wifi size={25} strokeWidth={2.4} /></div><div><strong>岚连<span className="brand-period">·</span></strong><span className="brand-en">CDUTYB 专版</span></div></div>
    <div className="workspace-label">你的校园网络空间</div>
    <nav aria-label="主导航" ref={navRef}>
      <span className="nav-glider" aria-hidden="true" ref={gliderRef} />
      {tabs.map(item => <button key={item.id} type="button" className={tab === item.id ? 'nav-item active' : 'nav-item'} aria-label={item.label} aria-current={tab === item.id ? 'page' : undefined} onClick={() => onSelect(item.id)}>
        <item.icon size={19} strokeWidth={1.8} /><span>{item.label}</span>{item.id === 'profiles' && <span className="nav-count">{profileCount}</span>}
      </button>)}
    </nav>
    <div className="sidebar-bottom">
      <div className="sidebar-note"><span className="tiny-orbit"><Sparkles size={18} /></span><strong>连接，从简单开始</strong><p>少一点等待<br />多一点校园的精彩</p><span className="note-line" /></div>
      <button type="button" className="help-link" onClick={onHelp}><CircleHelp size={17} />使用帮助<ExternalLink size={13} /></button>
      <div className="sidebar-version"><span className="version-dot" />Campus Link <span>v{version}</span></div>
    </div>
  </>;
  return <aside className="sidebar">
    {liquid ? <><SidebarGlass acrylic={acrylic} /><div className="lg-panel-inner">{content}</div></> : content}
  </aside>;
});
