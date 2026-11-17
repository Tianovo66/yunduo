import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';

export default function ChatEntrySwitch({ current }: { current: 'nuwa' | 'flyask' }) {
  const location = useLocation();
  return (
    <nav aria-label="对话入口" className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-white p-1.5">
      {([
        { key: 'flyask', to: '/chat', label: '飞问·云朵' },
        { key: 'nuwa', to: '/agent', label: '独立平台页' },
      ] as const).map(entry => {
        const active = current === entry.key;
        return (
          <Link key={entry.key} to={active ? location.pathname + location.search : entry.to}
            aria-current={active ? 'page' : undefined}
            className={cn('flex min-h-12 items-center justify-center rounded-xl px-2 py-3 text-center text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:text-base',
              active ? 'bg-ink text-white' : 'bg-primary-100 text-ink hover:bg-primary-200')}>
            {entry.label}
          </Link>
        );
      })}
    </nav>
  );
}
