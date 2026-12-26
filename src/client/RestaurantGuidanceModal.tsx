import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Compass,
  ExternalLink,
  Footprints,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Square,
  X,
} from 'lucide-react';
import {
  buildDirectionsUrl,
  buildOsmEmbedUrl,
  cardinalDirectionFr,
  computeBearingDegrees,
  computeDistanceMeters,
  computeRelativeHeadingDegrees,
  estimateTravelMinutes,
  formatDistance,
  isValidCoords,
  roundCoord,
} from '../core/geo';
import type { RestaurantConfig } from '../core/types';

interface RestaurantGuidanceModalProps {
  open: boolean;
  restaurant: RestaurantConfig;
  primaryColor: string;
  onClose: () => void;
}

interface OrientationPermissionEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

interface DeviceOrientationStatic {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function unwrapAngle(prevContinuous: number, targetDeg: number): number {
  const prevNorm = ((prevContinuous % 360) + 360) % 360;
  let delta = targetDeg - prevNorm;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return prevContinuous + delta;
}

export const RestaurantGuidanceModal: React.FC<RestaurantGuidanceModalProps> = ({
  open,
  restaurant,
  primaryColor,
  onClose,
}) => {
  const hasRestaurantCoords = isValidCoords(restaurant.latitude, restaurant.longitude);
  const targetLat = restaurant.latitude ?? 0;
  const targetLng = restaurant.longitude ?? 0;

  const [tracking, setTracking] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [userPos, setUserPos] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    speed: number | null;
    heading: number | null;
  } | null>(null);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [needsCompassPermission, setNeedsCompassPermission] = useState(false);
  const [showMap, setShowMap] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const arrowAngleRef = useRef(0);
  const dialAngleRef = useRef(0);
  const [arrowRotation, setArrowRotation] = useState(0);
  const [dialRotation, setDialRotation] = useState(0);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTracking(false);
  }, []);

  const startTracking = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    setGpsError(null);
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    setTracking(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        setUserPos({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
          speed: typeof pos.coords.speed === 'number' ? pos.coords.speed : null,
          heading:
            typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
              ? pos.coords.heading
              : null,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'Autorisez l’accès à votre position pour suivre la direction en direct.'
          );
          setTracking(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError('Signal GPS indisponible pour le moment. Vérifiez que le GPS est activé.');
        } else {
          setGpsError('Localisation en cours… Déplacez-vous en zone dégagée si le signal tarde.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 12000,
      }
    );
  }, []);

  // Écoute de l'orientation de l'appareil (boussole)
  const attachCompassListener = useCallback(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return () => {};

    const onOrientation = (ev: Event) => {
      const event = ev as OrientationPermissionEvent;
      let heading: number | null = null;
      if (typeof event.webkitCompassHeading === 'number' && Number.isFinite(event.webkitCompassHeading)) {
        heading = event.webkitCompassHeading;
      } else if (typeof event.alpha === 'number' && Number.isFinite(event.alpha)) {
        // Sur Android, alpha croît dans le sens anti-horaire depuis le Nord magnétique
        if (ev.type === 'deviceorientationabsolute' || event.absolute) {
          heading = (360 - event.alpha) % 360;
        }
      }
      if (heading !== null) {
        setCompassHeading(heading);
      }
    };

    window.addEventListener('deviceorientationabsolute', onOrientation, true);
    window.addEventListener('deviceorientation', onOrientation, true);
    return () => {
      window.removeEventListener('deviceorientationabsolute', onOrientation, true);
      window.removeEventListener('deviceorientation', onOrientation, true);
    };
  }, []);

  const handleRequestCompassPermission = async () => {
    if (typeof window === 'undefined') return;
    const ctor = (window as unknown as { DeviceOrientationEvent?: DeviceOrientationStatic })
      .DeviceOrientationEvent;
    if (ctor?.requestPermission) {
      try {
        const res = await ctor.requestPermission();
        if (res === 'granted') {
          setNeedsCompassPermission(false);
          attachCompassListener();
        }
      } catch {
        setNeedsCompassPermission(false);
      }
    }
  };

  // Cycle de vie : lance automatiquement le suivi GPS & la boussole à l'ouverture
  useEffect(() => {
    if (!open || !hasRestaurantCoords) {
      stopTracking();
      return;
    }

    startTracking();

    let cleanupCompass: (() => void) | undefined;
    if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      const ctor = (window as unknown as { DeviceOrientationEvent?: DeviceOrientationStatic })
        .DeviceOrientationEvent;
      if (typeof ctor?.requestPermission === 'function') {
        setNeedsCompassPermission(true);
      } else {
        setNeedsCompassPermission(false);
        cleanupCompass = attachCompassListener();
      }
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);

    return () => {
      stopTracking();
      cleanupCompass?.();
      window.removeEventListener('keydown', onKey);
    };
  }, [open, hasRestaurantCoords, startTracking, stopTracking, attachCompassListener, onClose]);

  const distanceMeters =
    userPos && hasRestaurantCoords
      ? computeDistanceMeters(userPos.lat, userPos.lng, targetLat, targetLng)
      : null;

  const bearingDeg =
    userPos && hasRestaurantCoords
      ? computeBearingDegrees(userPos.lat, userPos.lng, targetLat, targetLng)
      : null;

  // Cap actif de l'appareil : priorité à la boussole, repli sur le cap GPS en mouvement
  const activeDeviceHeading =
    compassHeading !== null
      ? compassHeading
      : userPos?.heading !== null &&
        userPos?.heading !== undefined &&
        (userPos.speed === null || userPos.speed > 0.5)
      ? userPos.heading
      : null;

  const headingSource =
    compassHeading !== null
      ? 'Boussole active'
      : activeDeviceHeading !== null
      ? 'Cap GPS'
      : 'Nord en haut';

  const arrived = distanceMeters !== null && distanceMeters <= 50;

  // Rotation continue sans saut 359° -> 0°
  useEffect(() => {
    if (bearingDeg === null) return;
    const targetArrow = computeRelativeHeadingDegrees(bearingDeg, activeDeviceHeading);
    const nextArrow = unwrapAngle(arrowAngleRef.current, targetArrow);
    arrowAngleRef.current = nextArrow;
    setArrowRotation(nextArrow);

    const targetDial = activeDeviceHeading !== null ? (360 - activeDeviceHeading) % 360 : 0;
    const nextDial = unwrapAngle(dialAngleRef.current, targetDial);
    dialAngleRef.current = nextDial;
    setDialRotation(nextDial);
  }, [bearingDeg, activeDeviceHeading]);

  const travel = distanceMeters !== null ? estimateTravelMinutes(distanceMeters) : null;
  const accentColor = arrived ? 'var(--status-success)' : primaryColor;
  const restaurantName = restaurant.name?.trim() || 'Restaurant';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="guidance-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[72] flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-elevated sm:rounded-2xl"
          >
            {/* En-tête */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ backgroundColor: accentColor }}
                >
                  <Navigation className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="guidance-modal-title"
                    className="truncate text-[17px] font-extrabold tracking-tight text-[var(--text-primary)]"
                  >
                    Direction : {restaurantName}
                  </h2>
                  <p className="truncate text-[13px] text-[var(--text-secondary)]">
                    {restaurant.address ||
                      (hasRestaurantCoords
                        ? `${roundCoord(targetLat, 5)}, ${roundCoord(targetLng, 5)}`
                        : 'Position non renseignée')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer le guidage"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-secondary)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-5 py-5">
              {!hasRestaurantCoords ? (
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-5 text-center">
                  <MapPin
                    className="mx-auto h-7 w-7 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-[15px] font-bold text-[var(--text-primary)]">
                    Position exacte non définie
                  </p>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    Le restaurant n’a pas encore enregistré ses coordonnées GPS.
                  </p>
                </div>
              ) : (
                <>
                  {/* Cadran directionnel de précision */}
                  <div className="flex flex-col items-center">
                    <div className="relative flex h-[248px] w-[248px] items-center justify-center">
                      {/* Couronne boussole (N, E, S, O) */}
                      <motion.div
                        animate={{ rotate: dialRotation }}
                        transition={{ type: 'spring', stiffness: 110, damping: 20, mass: 0.7 }}
                        className="absolute inset-0"
                        aria-hidden="true"
                      >
                        <svg viewBox="0 0 248 248" className="h-full w-full">
                          <circle
                            cx="124"
                            cy="124"
                            r="116"
                            fill="var(--surface-canvas)"
                            stroke="var(--border-subtle)"
                            strokeWidth="1.5"
                          />
                          <circle
                            cx="124"
                            cy="124"
                            r="88"
                            fill="none"
                            stroke="var(--border-subtle)"
                            strokeDasharray="3 5"
                            strokeWidth="1"
                          />
                          <circle
                            cx="124"
                            cy="124"
                            r="58"
                            fill="var(--surface-card)"
                            stroke="var(--border-subtle)"
                            strokeWidth="1"
                          />
                          {/* Repères gradués tous les 30° */}
                          {Array.from({ length: 12 }).map((_, i) => (
                            <line
                              key={i}
                              x1="124"
                              y1="11"
                              x2="124"
                              y2={i % 3 === 0 ? '20' : '16'}
                              stroke={i === 0 ? accentColor : 'var(--text-secondary)'}
                              strokeWidth={i % 3 === 0 ? '2.5' : '1.25'}
                              strokeOpacity={i === 0 ? 1 : 0.45}
                              transform={`rotate(${i * 30} 124 124)`}
                            />
                          ))}
                          <text
                            x="124"
                            y="34"
                            textAnchor="middle"
                            fontSize="12"
                            fontWeight="800"
                            fill={accentColor}
                          >
                            N
                          </text>
                          <text
                            x="216"
                            y="128"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill="var(--text-secondary)"
                          >
                            E
                          </text>
                          <text
                            x="124"
                            y="222"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill="var(--text-secondary)"
                          >
                            S
                          </text>
                          <text
                            x="32"
                            y="128"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill="var(--text-secondary)"
                          >
                            O
                          </text>
                        </svg>
                      </motion.div>

                      {/* Flèche directionnelle toujours pointée vers le restaurant */}
                      {bearingDeg !== null && !arrived && (
                        <motion.div
                          animate={{ rotate: arrowRotation }}
                          transition={{ type: 'spring', stiffness: 130, damping: 20, mass: 0.6 }}
                          className="pointer-events-none absolute inset-0"
                          aria-hidden="true"
                        >
                          <svg viewBox="0 0 248 248" className="h-full w-full">
                            <path
                              d="M124 22 L139 60 L124 52 L109 60 Z"
                              fill={accentColor}
                            />
                            <line
                              x1="124"
                              y1="52"
                              x2="124"
                              y2="68"
                              stroke={accentColor}
                              strokeWidth="3"
                              strokeLinecap="round"
                            />
                          </svg>
                        </motion.div>
                      )}

                      {/* Lecture centrale */}
                      <div className="relative z-10 flex flex-col items-center px-3 text-center">
                        {arrived ? (
                          <>
                            <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--status-success)]">
                              Arrivé
                            </span>
                            <span className="mt-0.5 font-mono-num text-[24px] font-extrabold leading-tight text-[var(--text-primary)]">
                              {formatDistance(distanceMeters)}
                            </span>
                          </>
                        ) : distanceMeters !== null && bearingDeg !== null ? (
                          <>
                            <span className="font-mono-num text-[28px] font-extrabold leading-none tracking-tight text-[var(--text-primary)]">
                              {formatDistance(distanceMeters)}
                            </span>
                            <span
                              className="mt-1.5 text-[12px] font-bold uppercase tracking-[0.08em]"
                              style={{ color: accentColor }}
                            >
                              {cardinalDirectionFr(bearingDeg)}
                            </span>
                            <span className="mt-0.5 font-mono-num text-[11px] font-medium text-[var(--text-secondary)]">
                              Cap {Math.round(bearingDeg)}°
                            </span>
                          </>
                        ) : (
                          <>
                            <LocateFixed
                              className="h-6 w-6 animate-pulse text-[var(--text-secondary)]"
                              aria-hidden="true"
                            />
                            <span className="mt-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">
                              Acquisition GPS…
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <p className="mt-3 max-w-xs text-center text-[12.5px] leading-snug text-[var(--text-secondary)]">
                      La flèche reste toujours pointée vers le restaurant, même si vous vous déplacez ou tournez l’appareil.
                    </p>
                  </div>

                  {/* Statistiques rapides */}
                  <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] py-3 text-center">
                    <div className="px-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                        À pied
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1 font-mono-num text-[14px] font-bold text-[var(--text-primary)]">
                        <Footprints className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        <span>{travel ? `~${travel.walkMinutes} min` : '—'}</span>
                      </p>
                    </div>
                    <div className="px-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                        Précision
                      </p>
                      <p className="mt-0.5 font-mono-num text-[14px] font-bold text-[var(--text-primary)]">
                        {userPos && userPos.accuracy > 0 ? `±${userPos.accuracy} m` : '—'}
                      </p>
                    </div>
                    <div className="px-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                        Capteur
                      </p>
                      <p className="mt-0.5 truncate text-[12.5px] font-bold text-[var(--text-primary)]">
                        {headingSource}
                      </p>
                    </div>
                  </div>

                  {gpsError && (
                    <div className="rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/12 px-3.5 py-2.5 text-[13px] font-medium text-[var(--text-primary)]">
                      {gpsError}
                    </div>
                  )}

                  {/* Boutons d'action */}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => (tracking ? stopTracking() : startTracking())}
                      className={`inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl px-4 text-[14px] font-bold transition hover:brightness-110 active:scale-[0.99] ${
                        tracking
                          ? 'border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-[var(--text-primary)]'
                          : 'text-white'
                      }`}
                      style={tracking ? undefined : { backgroundColor: primaryColor }}
                    >
                      {tracking ? (
                        <>
                          <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          <span>Arrêter le suivi</span>
                        </>
                      ) : (
                        <>
                          <LocateFixed className="h-4 w-4" aria-hidden="true" />
                          <span>Suivre en direct</span>
                        </>
                      )}
                    </button>

                    {needsCompassPermission && (
                      <button
                        type="button"
                        onClick={handleRequestCompassPermission}
                        className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-4 text-[14px] font-bold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
                      >
                        <Compass className="h-4 w-4" style={{ color: primaryColor }} aria-hidden="true" />
                        <span>Activer la boussole</span>
                      </button>
                    )}
                  </div>

                  {/* Carte OpenStreetMap repliable + lien Google Maps */}
                  <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowMap((v) => !v)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-canvas)] px-3.5 text-[13.5px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--surface-muted)]"
                      >
                        <MapIcon className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                        <span>{showMap ? 'Masquer la carte' : 'Voir la carte'}</span>
                      </button>
                      <a
                        href={buildDirectionsUrl(targetLat, targetLng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-3.5 text-[13.5px] font-bold text-white transition hover:brightness-110"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        <span>Itinéraire Maps</span>
                      </a>
                    </div>

                    {showMap && (
                      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)]">
                        <iframe
                          title={`Carte de ${restaurantName}`}
                          src={buildOsmEmbedUrl(targetLat, targetLng)}
                          className="h-[210px] w-full border-0"
                          loading="lazy"
                          referrerPolicy="no-referrer-when-downgrade"
                        />
                        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                          <span className="font-mono-num">
                            {roundCoord(targetLat, 5)}, {roundCoord(targetLng, 5)}
                          </span>
                          <span>© OpenStreetMap</span>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
