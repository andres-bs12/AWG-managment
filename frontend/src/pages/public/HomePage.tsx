import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { knownOrders } from '../../api/formTokens'
import { formToResume, markFormResumed } from '../../lib/formReturn'
import { cachedPreorder, formatPreorderMonth, markSoldOutSeen, preorderOf, preorderYear, rememberPreorder, soldOutSeen } from '../../lib/preorder'
import { api } from '../../api/client'
import { CabinScene } from '../../components/public/CabinScene'
import { Countdown } from '../../components/public/Countdown'
import { SoldOutDialog } from '../../components/public/SoldOutDialog'
import { TrackDialog } from '../../components/public/TrackDialog'
import { VillageStreet } from '../../components/public/VillageStreet'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { useLocale } from '../../i18n/LocaleContext'
import styles from './HomePage.module.css'

/** The opening curtain (PublicLayout) marks <html> while it covers the page. */
function watchIntro(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-intro'] })
  return () => observer.disconnect()
}
const introOver = () => document.documentElement.dataset.intro !== 'on'

export function HomePage() {
  const { t, locale } = useLocale()
  const navigate = useNavigate()
  const [dialogOpen, setDialogOpen] = useState(false)
  const staffDevice = useSearchParams()[0].get('staff') === '1'
  // One anonymous page view per visit; the stall iPad (?staff=1) is not a visitor.
  // This phone opened a form and has not sent it: the site takes it back there, once per tab.
  // Only when the visit starts here (the address typed, a bookmark, a link from outside). A link inside the site
  // that leads home, such as the logo on the form itself, shows the home page: nobody is bounced back.
  const arrivedHere = useLocation().key === 'default'
  const resume = useRef(staffDevice || !arrivedHere ? null : formToResume()).current
  // Noted and left in one step: the note is what keeps the home page reachable afterwards.
  useEffect(() => {
    if (!resume) return
    markFormResumed(resume.code)
    void navigate(`/form/${encodeURIComponent(resume.token)}`, { replace: true })
  }, [resume, navigate])
  useEffect(() => { if (!staffDevice && !resume) void api.metrics.track({ event: 'home_view' }).catch(() => {}) }, [staffDevice, resume])
  // Sold out with pre-orders open: a board hangs on the stall, the order button says pre-order, and a
  // pop-up greets the visitor once (the stall iPad is not a visitor).
  const [preorder, setPreorder] = useState(cachedPreorder)
  useEffect(() => {
    if (resume) return
    let active = true
    // On a failed request the page keeps what it showed: /buy asks again and has the last word.
    api.shop.getConfig().then(config => {
      const next = preorderOf(config)
      rememberPreorder(next)
      if (active) { setPreorder(next); setConfirmed(true) }
    }).catch(() => {})
    return () => { active = false }
  }, [resume])
  // The board and the button may show what this browser saw last; the pop-up waits for the server's word.
  const [confirmed, setConfirmed] = useState(false)
  const [greeted, setGreeted] = useState(false)
  // The greeting waits for the opening curtain to lift, so it pops in where the visitor can see it.
  const curtainUp = useSyncExternalStore(watchIntro, introOver)
  const greet = !!preorder && confirmed && curtainUp && !staffDevice && !greeted && !dialogOpen && !soldOutSeen(preorder.season)
  const closeGreeting = () => { if (preorder) markSoldOutSeen(preorder.season); setGreeted(true) }
  const track = () => {
    // A phone that already has an order goes to it; another code can be entered there.
    const known = staffDevice ? undefined : knownOrders()[0]
    if (known) navigate(`/track/${encodeURIComponent(known.code)}`)
    else setDialogOpen(true)
  }
  const year = preorder ? preorderYear(preorder) : null
  if (resume) return null

  return (
    <div className={styles.hero}>
      <div className={styles.copyTop}>
        <h1 className={styles.title}>{t('brand')}</h1>
        <p className={styles.subtitle}>{t('heroSubtitle')}</p>
        <div className={styles.clock}>
          <Countdown />
        </div>
      </div>

      {/* sky → stall on its street → clear snow for the buttons: one ground line for everything */}
      <div className={styles.stage}>
        <div className={styles.scene}>
          <CabinScene title={t('sceneAlt')} sign={preorder ? { title: t('soldOutSign'), line: t('soldOutSignLine', { season: preorder.season }) } : undefined} />
        </div>
        <VillageStreet />
      </div>

      <div className={styles.ctas}>
        {/* One primary action (order), tracking is secondary. Text only: the scene is the illustration. */}
        <ButtonLink to="/buy" size="lg" fullWidth>
          {!preorder ? t('buyCta') : year ? t('preorderCta', { year }) : t('preorderCtaPlain')}
        </ButtonLink>
        <Button variant="secondary" size="lg" fullWidth onClick={track}>
          {t('trackCta')}
        </Button>
      </div>

      {greet && preorder ? (
        <SoldOutDialog
          season={preorder.season}
          year={year}
          month={preorder.shipsFrom ? formatPreorderMonth(preorder.shipsFrom, locale) : null}
          onClose={closeGreeting}
          onTrack={() => { closeGreeting(); track() }}
        />
      ) : null}
      {dialogOpen ? (
        <TrackDialog
          onClose={() => setDialogOpen(false)}
          onSubmit={(code) => {
            setDialogOpen(false)
            navigate(`/track/${encodeURIComponent(code)}`)
          }}
        />
      ) : null}
    </div>
  )
}
