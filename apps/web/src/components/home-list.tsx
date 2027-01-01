import { type ReactNode, useId, useState } from 'react';
import { Button } from '@/components/ui/button';

export interface HomeItem {
  key: string;
  link: ReactNode;
  details: (string | false | null)[];
}

const shownAtFirst = 5;

/** One group of a block of the home; without items it is not there. */
export function HomeList({ title, items }: { title: string; items: HomeItem[] }) {
  const titleId = useId();
  const [showsAll, setShowsAll] = useState(false);
  if (items.length === 0) return null;
  const shown = showsAll ? items : items.slice(0, shownAtFirst);
  const left = items.length - shown.length;
  return (
    <div className="flex flex-col gap-2">
      <h3 id={titleId} className="font-medium">
        {title}
      </h3>
      <ul aria-labelledby={titleId} className="flex flex-col divide-y rounded-lg border px-4">
        {shown.map(({ key, link, details }) => (
          <li key={key} className="flex min-w-0 flex-col gap-1 py-3 wrap-anywhere">
            {link}
            <span className="text-sm text-muted-foreground">
              {details.filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
      {left > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setShowsAll(true);
          }}
        >
          {left === 1 ? 'Mostrar el restante' : `Mostrar los ${String(left)} restantes`}
        </Button>
      )}
    </div>
  );
}
