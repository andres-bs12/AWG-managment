import { useEffect, useLayoutEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { InstagramIcon, INSTAGRAM_URL } from '../components/public/InstagramLink'
import { IntroCurtain } from '../components/public/IntroCurtain'
import { Snowfield } from '../components/public/Snowfield'
import { WinterBackdrop } from '../components/public/WinterBackdrop'
import { useLocale } from '../i18n/LocaleContext'
import { keepFormFocusVisible } from '../lib/publicFormFocus'
import { formToResume } from '../lib/formReturn'
import styles from './PublicLayout.module.css'

/** The opening curtain plays once per page load, and only when the visit starts on home. */
let introPlayed = false

function holdHeroEntrance(on: boolean) {
  if (on) document.documentElement.dataset.intro = 'on'
  else delete document.documentElement.dataset.intro
}

export function PublicLayout() {
  const { t, locale, setLocale } = useLocale()
  const location = useLocation()
  const quiet = location.pathname.startsWith('/form') || location.pathname.startsWith('/track')
  /** The home hero already shouts the brand, so the header there is only the language switch. */
  const atHome = location.pathname === '/'
  const [intro, setIntro] = useState(() => !introPlayed && atHome && !(new URLSearchParams(location.search).get('staff') !== '1' && formToResume()))

  /** Each public page names itself in the tab and in search results; the form sets its own step title. */
  useEffect(() => {
    const path = location.pathname
    if (path.startsWith('/form')) return
    const page = path === '/buy/thanks' ? 'shopThanksTitle' : path.startsWith('/buy') ? 'shopTitle' : path.startsWith('/track') ? 'trackTitle'
      : path === '/impressum' ? 'impressum' : path === '/agb' ? 'terms' : path === '/datenschutz' ? 'privacy' : null
    document.title = page ? `${t(page)} · ${t('brand')}` : t('metaHomeTitle')
  }, [location.pathname, t])

  /** Pauses the home entrance animations under the curtain, so they play as it lifts. */
  useLayoutEffect(() => {
    if (!intro) return
    holdHeroEntrance(true)
    return () => holdHeroEntrance(false)
  }, [intro])

  return (
    <div data-public-shell className={`${styles.shell} ${quiet ? styles.quiet : ''}`} onFocus={(event) => {
      const target = event.target
      // Forms repair their own focus; header/footer links need the same viewport clearance.
      if (!(target instanceof HTMLElement) || target.closest('main')) return
      keepFormFocusVisible(event)
    }}>
      {intro ? (
        <IntroCurtain
          label={t('introLoading')}
          onReveal={() => holdHeroEntrance(false)}
          onDone={() => {
            introPlayed = true
            setIntro(false)
          }}
        />
      ) : null}
      <WinterBackdrop mood={quiet ? 'calm' : 'hero'} />
      <Snowfield density={quiet ? 'low' : 'full'} />
      <header className={styles.top}>
        {atHome ? (
          <span />
        ) : (
          <Link className={styles.brand} to="/">
            {t('brand')}
          </Link>
        )}
        <div className={styles.lang} role="group" aria-label={t('lang')}>
          <button type="button" data-on={locale === 'en' ? 'true' : 'false'} onClick={() => setLocale('en')}>
            EN
          </button>
          <button type="button" data-on={locale === 'de' ? 'true' : 'false'} onClick={() => setLocale('de')}>
            DE
          </button>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
      <footer className={styles.footer}>
        <p className={styles.note}>{t('footerNote')}</p>
        <nav className={styles.legal} aria-label={t('impressum')}>
          <Link to="/impressum">{t('impressum')}</Link>
          <Link to="/agb">{t('terms')}</Link>
          <Link to="/datenschutz">{t('privacy')}</Link>
        </nav>
        <a className={styles.social} href={INSTAGRAM_URL} rel="noreferrer" target="_blank">
          <InstagramIcon className={styles.socialIcon} />
          <span className={styles.socialLabel}>{t('instagram')}</span>
        </a>
      </footer>
    </div>
  )
}
