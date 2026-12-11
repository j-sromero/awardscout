import { useState } from 'react';
import { Cloud, Globe2, Luggage, MapPin, Palmtree, Plane, TrainFront } from 'lucide-react';

const SCENES = ['takeoff', 'luggage', 'globe', 'train', 'island'] as const;

export function TravelLoading({ label, hint }: { label: string; hint: string }) {
  const [scene] = useState(() => SCENES[Math.floor(Math.random() * SCENES.length)]);
  return (
    <div className="travel-loading" role="status" aria-label={label}>
      <div className={`travel-scene travel-scene-${scene}`} aria-hidden="true">
        {scene === 'takeoff' && <>
          <Cloud className="travel-cloud travel-cloud-one" size={35} />
          <Cloud className="travel-cloud travel-cloud-two" size={24} />
          <Plane className="travel-plane" size={46} />
          <span className="travel-runway" />
        </>}
        {scene === 'luggage' && <>
          <span className="travel-belt" />
          <Luggage className="travel-bag travel-bag-one" size={42} />
          <Luggage className="travel-bag travel-bag-two" size={34} />
          <MapPin className="travel-bag-pin" size={24} />
        </>}
        {scene === 'globe' && <>
          <Globe2 className="travel-globe" size={76} />
          <span className="travel-orbit"><Plane size={26} /></span>
        </>}
        {scene === 'train' && <>
          <span className="travel-track" />
          <TrainFront className="travel-train" size={52} />
          <MapPin className="travel-station" size={26} />
          <Cloud className="travel-cloud travel-cloud-one" size={28} />
        </>}
        {scene === 'island' && <>
          <span className="travel-sun" />
          <Palmtree className="travel-palm" size={62} />
          <span className="travel-island" />
          <span className="travel-wave travel-wave-one" />
          <span className="travel-wave travel-wave-two" />
        </>}
      </div>
      <div className="travel-loading-label" aria-hidden="true">{label}<span className="travel-dots"><i /><i /><i /></span></div>
      <div className="hint">{hint}</div>
    </div>
  );
}
