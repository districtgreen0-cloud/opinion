import { useStore } from '../store'
import { locate, startTracking, stopTracking } from '../hooks/useGeolocation'
import { toCell } from '../lib/h3'
import { km, fmtKm } from '../lib/format'
import { Icon } from './bits'
import { mapHandle } from '../map/handle'
import { ViewAnglesButton } from './ViewAngles'


export default function MapControls() {
  const pos = useStore((s) => s.pos)
  const city = useStore((s) => s.city)
  const armed = useStore((s) => s.teleportArmed)
  const arm = useStore((s) => s.armTeleport)
  const flyTo = useStore((s) => s.flyTo)
  const toast = useStore((s) => s.toast)
  const panelOpen = useStore((s) => s.tab !== 'explore' || !!s.selectedCell)
  // the mobile event strip sits above the dock → lift the controls over it (desktop unaffected)
  const stripUp = useStore((s) => s.tab === 'explore' && (s.homeFilter === 'event' || s.homeFilter === 'sport') && !s.selectedCell)
  const tallStrip = useStore((s) => s.homeFilter === 'sport')
  const tracking = useStore((s) => s.tracking)
  const geo = useStore((s) => s.geoStatus)
  const navOn = useStore((s) => !!s.nav)
  const bikes = useStore((s) => s.bikeLanes)
  const toggleBikes = () => {
    const st = useStore.getState()
    st.setBikeLanes(!bikes)
    if (bikes) return toast('Bike roads off')
    const z = mapHandle.current?.getZoom() ?? 16
    toast(z < 11 ? 'Bike roads on · zoom in to see them' : 'Bike roads on · solid = cycleway, dashed = shared bike road', 'violet')
  }

  // 📍 real device location: continuous GPS on / off
  const toggleLocation = async () => {
    if (tracking) {
      stopTracking()
      return toast('Location off')
    }
    toast('Locating you…')
    const ok = await startTracking()
    const st = useStore.getState()
    if (ok && st.pos) {
      toast(`Location on · ${st.geoAcc ? `±${st.geoAcc} m` : 'live'}`, 'mint')
      flyTo(st.pos.lng, st.pos.lat, 16.8)
    } else toast(st.geoError ?? 'Location unavailable right now', 'ember')
  }
  // 📷 straight to the camera in the hex you're standing in
  const camera = async () => {
    let p = useStore.getState().pos
    if (!p) {
      await startTracking()
      p = useStore.getState().pos
    }
    if (!p) return toast('Turn on location (or Teleport) to capture a memory here', 'ember')
    const st = useStore.getState()
    st.setHexTab('memory')
    st.selectCell(toCell(p.lat, p.lng))
    st.requestCamera()
  }

  const centre = async () => {
    const cur = useStore.getState().pos
    if (cur) return flyTo(cur.lng, cur.lat, 16.6)
    const ok = await locate()
    const p = useStore.getState().pos
    if (ok && p) {
      const d = km(p.lat, p.lng, city.center[1], city.center[0])
      if (d > 25) toast(`You're ${fmtKm(d)} from ${city.name}. Teleport to speak here.`)
      flyTo(p.lng, p.lat, 16.6)
    } else {
      toast('Location unavailable · demo mode: tap Teleport, then the map', 'ember')
      arm(true)
    }
  }

  const cube = 'btn-black relative grid h-10 w-10 place-items-center !rounded-[14px] !p-0'
  const ic = 'h-[17px] w-[17px]'
  return (
    <div className={`pointer-events-auto absolute right-3 ${stripUp ? (tallStrip ? 'bottom-[calc(var(--dock-h)+188px)]' : 'bottom-[calc(var(--dock-h)+148px)]') : 'bottom-[calc(var(--dock-h)+64px)]'} lg:bottom-[calc(var(--dock-h)+12px)] z-20 flex-col items-end gap-2 md:right-4 ${navOn ? 'hidden' : `md:flex ${panelOpen ? 'hidden' : 'flex'}`}`}>
      {armed && <div className="glass rounded-xl px-3 py-2 text-[12px] text-ember">Tap anywhere to place yourself</div>}
      <div className="flex flex-col items-center gap-1.5">
        <ViewAnglesButton className={cube} iconClass={ic} />
        <button
          onClick={toggleBikes}
          className={`${cube} ${bikes ? '!border-[#b26bff]/70 !text-[#c99bff] shadow-[0_0_14px_rgba(178,107,255,.35)]' : ''}`}
          aria-pressed={bikes}
          aria-label={bikes ? 'Bike roads on · tap to hide' : 'Show bike roads'}
          title={bikes ? 'Bike roads on' : 'Bike roads'}
        >
          <Icon name="bike" className={ic} />
          {bikes && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[#b26bff] shadow-[0_0_8px_#b26bff]" />}
        </button>
        <button onClick={() => useStore.getState().setNavSearch(true)} className={cube} aria-label="Navigate: where to?" title="Where to?">
          <Icon name="compass" className={ic} />
        </button>
        <button onClick={camera} className={cube} aria-label="Capture a memory here" title="Memory · camera">
          <Icon name="camera" className={ic} />
        </button>
        <button
          onClick={toggleLocation}
          className={`${cube} ${tracking ? '!border-[#14f195]/60 !text-[#14f195]' : ''}`}
          aria-pressed={tracking}
          aria-label={tracking ? 'Location on · tap to turn off' : 'Turn on location'}
          title={tracking ? 'Live GPS on' : 'Location off'}
        >
          <Icon name="pin" className={ic} loop={geo === 'asking' || tracking} />
          {tracking && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[#14f195] shadow-[0_0_8px_#14f195]" />}
        </button>
        <button onClick={centre} className={cube} aria-label="Centre on my location" title="Centre">
          <Icon name="target" className={ic} />
        </button>
      </div>
      {pos && (
        <div className="text-[10px] tracking-[0.18em] text-fog uppercase">{pos.source === 'gps' ? 'GPS lock' : 'Teleported · demo'}</div>
      )}
    </div>
  )
}
