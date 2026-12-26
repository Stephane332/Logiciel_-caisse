import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeImgProps {
  value: string;
  size?: number;
  alt?: string;
  className?: string;
}

export const QrCodeImg: React.FC<QrCodeImgProps> = ({
  value,
  size = 200,
  alt = 'Code QR',
  className = '',
}) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!value) {
      setDataUrl('');
      return;
    }
    void QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#1F1B16',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (failed || !value) {
    return (
      <div
        className={`flex items-center justify-center rounded-[12px] border border-[var(--border-subtle)] bg-white text-[12px] font-medium text-[#5C544B] ${className}`}
        style={{ width: size, height: size }}
      >
        QR indisponible
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        className={`animate-pulse rounded-[12px] border border-[var(--border-subtle)] bg-white ${className}`}
        style={{ width: size, height: size }}
        aria-label={alt}
      />
    );
  }

  return (
    <div
      className={`inline-flex items-center justify-center rounded-[14px] border border-[#E2D9CE] bg-white p-2.5 shadow-sm ${className}`}
    >
      <img
        src={dataUrl}
        alt={alt}
        width={size}
        height={size}
        className="block rounded-[6px]"
      />
    </div>
  );
};
