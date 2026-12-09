import { useEffect, useRef } from 'react';
import { ArrowRight, Copy, ExternalLink, GraduationCap } from 'lucide-react';

const maintainerAvatar = `${import.meta.env.BASE_URL}maintainer-w3f7.jpg`;
const authorProfile = 'https://github.com/PowerT-0704';
const authorEmail = 'wus21165@gmail.com';
const outlineSpeed = 95;

interface OverviewSchemeCardProps {
  name?: string;
  protocol?: string;
  version?: string;
  portal?: string;
  showAuthor: boolean;
  onOpenAuthor: (url: string) => void;
  onCopyAuthorEmail: (email: string) => void;
  onManage: () => void;
}

export function OverviewSchemeCard({ name, protocol, version, portal, showAuthor, onOpenAuthor, onCopyAuthorEmail, onManage }: OverviewSchemeCardProps) {
  const card = useRef<HTMLElement>(null);
  const outline = useRef<SVGRectElement>(null);

  useEffect(() => {
    const element = card.current;
    const stroke = outline.current;
    if (!element || !stroke) return;
    const measureOutline = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width <= 1 || height <= 1) return;
      const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) - .5;
      const perimeter = 2 * (width + height - 2 - 4 * radius) + 2 * Math.PI * radius;
      stroke.setAttribute('pathLength', String(perimeter));
      stroke.style.setProperty('--outline-perimeter', `${perimeter}px`);
      stroke.style.setProperty('--outline-duration', `${perimeter / outlineSpeed}s`);
    };
    measureOutline();
    const resize = new ResizeObserver(measureOutline);
    resize.observe(element);
    let inView = false;
    const updatePlayback = () => {
      element.toggleAttribute('data-play-border', inView && document.visibilityState === 'visible' && document.hasFocus());
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updatePlayback();
    });
    observer.observe(element);
    document.addEventListener('visibilitychange', updatePlayback);
    window.addEventListener('focus', updatePlayback);
    window.addEventListener('blur', updatePlayback);
    return () => {
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener('visibilitychange', updatePlayback);
      window.removeEventListener('focus', updatePlayback);
      window.removeEventListener('blur', updatePlayback);
    };
  }, []);

  return <section ref={card} className="campus-card overview-scheme" aria-label="当前连接方案">
    <svg className="scheme-outline" aria-hidden="true" focusable="false">
      <rect ref={outline} x=".5" y=".5" fill="none" />
    </svg>
    <div className="overview-scheme-heading">
      <GraduationCap size={20} strokeWidth={1.65} aria-hidden="true" />
      <h3>{name ?? '尚未选择学校'}</h3>
    </div>
    {protocol && <p>{protocol}{version && <> <span>·</span> v{version}</>}</p>}
    {portal && <p className="overview-scheme-portal" title={portal}>{portal}</p>}
    {showAuthor && <div className="scheme-author" role="group" aria-label="专版维护者">
      <span className="scheme-author-portrait"><img src={maintainerAvatar} alt="" width={32} height={32} decoding="async" /></span>
      <div className="scheme-author-details">
        <button type="button" className="scheme-author-link scheme-author-name" aria-label="在 GitHub 查看 W3F7" onClick={() => onOpenAuthor(authorProfile)}>
          <strong>W3F7</strong><span>专版维护</span><ExternalLink size={11} aria-hidden="true" />
        </button>
        <button type="button" className="scheme-author-link scheme-author-email" aria-label="复制维护者邮箱" title={authorEmail} onClick={() => onCopyAuthorEmail(authorEmail)}>
          <span>{authorEmail}</span><Copy size={11} aria-hidden="true" />
        </button>
      </div>
    </div>}
    <button type="button" className="text-button" onClick={onManage}>管理连接方案<ArrowRight size={14} /></button>
  </section>;
}
