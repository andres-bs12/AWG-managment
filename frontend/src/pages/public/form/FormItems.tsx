import { useState } from 'react'
import { OrnamentOverview } from '../../../components/public/OrnamentOverview'
import { OptionalNote } from '../../../components/public/OptionalNote'
import type { OrderItem } from '../../../domain/types'
import type { FormItemDraft } from '../../../lib/formDraft'
import { useLocale } from '../../../i18n/LocaleContext'
import { previewItem, colorKeys } from '../../../lib/ornamentPresentation'
import { sizeKey } from '../../../lib/ornamentSize'
import { OrnamentPreview } from '../../../components/public/OrnamentPreview'
import { PhotoTiles } from '../../../components/public/PhotoTiles'
import { BackNameField } from '../../../components/public/BackNameField'
import { paintedNameValid } from '../../../lib/paintedName'
import styles from '../FormPage.module.css'

export function FormItems({ items, draft, errors, photoErrors, patch, addFiles, validate, backNameMax }: {
  items: OrderItem[]; backNameMax: number; draft: FormItemDraft[]; errors: Record<string, string>; photoErrors: Record<string, string>;
  patch: (id: string, partial: Partial<FormItemDraft>) => void; addFiles: (id: string, files: File[]) => Promise<void>; validate: (id: string) => void;
}) {
  const { t } = useLocale()
  const [activeId, setActiveId] = useState(draft[0]?.orderItemId ?? '')
  const overview = items.map(source => {
    const item = draft.find(row => row.orderItemId === source.id)
    return { ...previewItem(source, item), uid: source.id, petName: item?.petName ?? source.petName, editable: !!item }
  })
  // What was set at the stall, on one line: it is information, not something left to choose.
  const look = (source: OrderItem) => [
    source.size && t(sizeKey(source.size)),
    source.color ? `${t(colorKeys[source.color])}${source.color === 'grey' || source.color === 'white' ? ` (${t('legacyColour')})` : ''}` : '',
    source.finish ? t(source.finish === 'shiny' ? 'finishShiny' : 'finishMatte') : '',
    source.kind === 'custom' && source.withName ? t('reviewWithName') : '',
  ].filter(Boolean).join(' · ') || t('formFinishUnknown')
  return <>
    {/* A single ornament needs no overview list. */}
    {items.length > 1 && <OrnamentOverview items={overview} activeUid={activeId} onEdit={id => {
      setActiveId(id)
      const heading = document.getElementById(`form-editor-${id}`)
      heading?.focus({ preventScroll: true })
      heading?.scrollIntoView({ block: 'start', behavior: 'instant' })
    }} />}
    {items.map((source, index) => {
      const item = draft.find(row => row.orderItemId === source.id)
      // A ready-made piece has nothing to fill in.
      if (!item) return <section key={source.id} className={styles.item} data-form-ornament>
        <h2>{source.petName || t('ornamentN', { n: index + 1 })}</h2>
        <div className={styles.chosen} data-form-chosen>
          <div className={styles.chosenArt}><OrnamentPreview item={previewItem(source)} static /></div>
          <div className={styles.chosenText}><p className={styles.muted}>{t('finishedOrnament')}</p><p className={styles.chosenFacts}>{[look(source), source.withName ? source.backName : ''].filter(Boolean).join(' · ')}</p></div>
        </div>
      </section>
      const id = source.id
      // No box around an ornament (owner, 2026-12-01): on a phone its border and padding cost width the fields need.
      return <section key={id} className={styles.item} data-form-ornament onFocusCapture={() => setActiveId(id)}>
        {/* Same rule as /buy: "Kugel 1 von 2" only helps when there are several. */}
        {items.length > 1 && <h2 id={`form-editor-${id}`} tabIndex={-1}>{`${t('multiEditorHeading', { n: index + 1, total: items.length })}${item.petName.trim() ? ` – ${item.petName.trim()}` : ''}`}</h2>}
        <div className={styles.chosen} data-form-chosen>
          <div className={styles.chosenArt}><OrnamentPreview item={previewItem(source, item)} static /></div>
          <div className={styles.chosenText}><p className={styles.muted}>{t('formChosen')}</p><p className={styles.chosenFacts}>{look(source)}</p></div>
        </div>
        {/* Each missing thing gets a green check at the end of its label line once it is filled in. */}
        <ul className={styles.tasks}>
          <li className={styles.task} data-done={item.photos.length > 0}>
            <PhotoTiles wideAdd uid={id} petName={item.petName} photos={item.photos} needsReload={item.photosNeedReload} error={errors[`photos-${id}`]} fileError={photoErrors[id]} announceErrors={false} onAdd={files => addFiles(id, files)} onRemove={photoId => patch(id, { photos: item.photos.filter(photo => photo.id !== photoId) })} />
          </li>
          {source.withName && <li className={styles.task} data-done={paintedNameValid(item.backName, backNameMax, source.backName)}>
            <BackNameField id={`back-${id}`} label={t('backName')} hint={t('formBackNameHint', { max: backNameMax })} value={item.backName} max={backNameMax} saved={source.backName} error={errors[`back-${id}`]} tooLongMessage={t('formPaintedNameTooLong', { max: backNameMax })} announceError={false} onBlur={() => validate(`back-${id}`)} onChange={backName => patch(id, { backName })} />
          </li>}
        </ul>
        <OptionalNote id={`note-${id}`} value={item.note} onChange={note => patch(id, { note })} error={errors[`note-${id}`]} announceError={false} />
      </section>
    })}</>
}
