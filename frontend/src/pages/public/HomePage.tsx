import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { knownOrders } from '../../api/formTokens'
import { formToResume, markFormResumed } from '../../lib/formReturn'
import { cachedPreorder, formatPreorderMonth, preorderOf, rememberPreorder } from '../../lib/preorder'
import { api } from '../../api/client'
import { CabinScene } from '../../components/public/CabinScene'
import { Countdown } from '../../components/public/Countdown'
import { TrackDialog } from '../../components/public/TrackDialog'
import { VillageStreet } from '../../components/public/VillageStreet'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { useLocale } from '../../i18n/LocaleContext'
import styles from './HomePage.module.css'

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
  // Sold out with pre-orders open (staff setting): the subtitle and the order button say so.
  const [preorder, setPreorder] = useState(cachedPreorder)
  useEffect(() => {
    if (resume) return
    let active = true
    // On a failed request the page keeps what it showed: /buy asks again and has the last word.
    api.shop.getConfig().then(config => {
      const next = preorderOf(config)
      rememberPreorder(next)
      if (active) setPreorder(next)
    }).catch(() => {})
    return () => { active = false }
  }, [resume])
  if (resume) return null

  return (
    <div className={styles.hero}>
      <div className={styles.copyTop}>
        <h1 className={styles.title}>{t('brand')}</h1>
        <p className={styles.subtitle}>{preorder ? t('heroSoldOut', { season: preorder.season }) : t('heroSubtitle')}</p>
        {/* Sold out: the thank-you takes the countdown's place, so the scene and both buttons keep their room. */}
        {preorder ? <p className={styles.note}>{preorder.shipsFrom ? t('preorderThanks', { month: formatPreorderMonth(preorder.shipsFrom, locale) }) : t('preorderThanksPlain')}</p> : <div className={styles.clock}>
          <Countdown />
        </div>}
      </div>

      {/* sky → stall on its street → clear snow for the buttons: one ground line for everything */}
      <div className={styles.stage}>
        <div className={styles.scene}>
          <CabinScene title={t('sceneAlt')} />
        </div>
        <VillageStreet />
      </div>

      <div className={styles.ctas}>
        {/* One primary action (order), tracking is secondary. Text only: the scene is the illustration. */}
        <ButtonLink to="/buy" size="lg" fullWidth>
          {preorder ? t('preorderCta') : t('buyCta')}
        </ButtonLink>
        <Button variant="secondary" size="lg" fullWidth onClick={() => {
          // A phone that already has an order goes to it; another code can be entered there.
          const known = staffDevice ? undefined : knownOrders()[0]
          if (known) navigate(`/track/${encodeURIComponent(known.code)}`)
          else setDialogOpen(true)
        }}>
          {t('trackCta')}
        </Button>
      </div>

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
