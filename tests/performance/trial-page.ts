import { mountTrial } from '../../apps/desktop/renderer/pilot/cloudTrialPanel'
import { mountMeter } from '../../apps/desktop/renderer/pilot/cloudMeterPanel'
const slot = document.getElementById('review')!
const trial = document.getElementById('show-trial') as HTMLButtonElement
const meter = document.getElementById('show-meter') as HTMLButtonElement
const heading = document.querySelector('h1')!
const intro = document.querySelector('header p')!
const h = heading.textContent,
  text = intro.textContent
let unmount = mountTrial(slot)
function change(counters: boolean) {
  if ((counters ? meter : trial).getAttribute('aria-pressed') === 'true') return
  unmount()
  trial.setAttribute('aria-pressed', String(!counters))
  meter.setAttribute('aria-pressed', String(counters))
  heading.textContent = counters ? '哪些用量不能再相加？' : h
  intro.textContent = counters ? '对照三个云端接口，把输入、缓存读写和已包含的输出分开核对。' : text
  slot.setAttribute('aria-label', counters ? '单次用量与缓存' : '云端试运行记录')
  unmount = counters ? mountMeter(slot) : mountTrial(slot)
}
trial.addEventListener('click', () => change(false))
meter.addEventListener('click', () => change(true))
