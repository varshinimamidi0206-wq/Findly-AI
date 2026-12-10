import { memo, useState } from 'react';
import { Package } from 'lucide-react';

interface ItemPhotoProps {
  src?: string;
  alt: string;
  category?: string;
  className?: string;
}

export const ItemPhoto = memo(function ItemPhoto({
  src,
  alt,
  category,
  className = 'w-full h-44',
}: ItemPhotoProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${className} bg-slate-100 border border-slate-200 flex flex-col items-center justify-center text-slate-500 px-4 text-center`}
        role="img"
        aria-label={alt}
      >
        <Package className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
        <span className="text-xs font-medium text-slate-600 truncate max-w-full">
          {category || 'Campus Item'}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} object-cover bg-slate-100`}
    />
  );
});
