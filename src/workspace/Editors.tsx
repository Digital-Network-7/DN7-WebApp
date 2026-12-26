import { useState, type FormEvent } from 'react'
import { Check, Trash2, Plus, X } from 'lucide-react'
import { ApiProblem, devices, identities, unconfirmedWrite } from '../api/client'
import { describe } from '../api/problems'
import type { Catalog, Device, Identity, NewDevice, NewIdentity, Session } from '../api/models'
import { Busy, Dialog, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import { kindLabel, readTags, validate, type DialogState, type Selection } from './util'

interface Props {
  state: DialogState
  session: Session
  catalog: Catalog
  dismiss: () => void
  saved: (record: Selection, removed: boolean) => void
  reload: () => void
  signOut: (expired: boolean) => void
}

function DeviceFields({
  item,
  catalog,
  identityId,
  setIdentityId,
  tags,
  setTags,
}: {
  item?: Device
  catalog: Catalog
  identityId: string
  setIdentityId: (id: string) => void
  tags: string[]
  setTags: (tags: string[]) => void
}) {
  const { t } = useLocale()
  const groups = [...new Set(catalog.devices.map((device) => device.group).filter(Boolean))]
  const linked = item?.identity_id
  const missing = linked && !catalog.identities.some((identity) => identity.id === linked)
  function addTags(input: HTMLInputElement) {
    const additions = readTags(input.value)
    if (!additions.length) return
    setTags([...new Set([...tags, ...additions])])
    input.value = ''
  }
  return (
    <>
      <label>
        {t('设备名称', 'Device name')}
        <input name="name" defaultValue={item?.name} required placeholder="web-prod-01" />
      </label>
      <div className="host-fields">
        <label>
          {t('主机地址', 'Host')}
          <input
            name="host"
            defaultValue={item?.host}
            required
            placeholder="server.example.com"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        <label>
          {t('端口', 'Port')}
          <input
            type="number"
            name="port"
            min={1}
            max={65535}
            step={1}
            defaultValue={item?.port ?? 22}
            required
          />
        </label>
      </div>
      <label>
        {t('SSH 身份', 'SSH identity')}
        <select
          name="identity"
          value={identityId}
          onChange={(event) => setIdentityId(event.target.value)}
        >
          <option value="">{t('暂不关联', 'No identity')}</option>
          {missing && (
            <option value={linked}>{t('已关联身份尚未载入', 'Linked identity not loaded')}</option>
          )}
          {catalog.identities.map((id) => (
            <option key={id.id} value={id.id}>
              {id.name} · {id.username}
            </option>
          ))}
        </select>
      </label>
      {missing && identityId === linked && (
        <p className="hint">
          {t(
            '保存其他修改会保留现有关联。可取消并刷新列表查看身份详情。',
            'Saving other changes keeps this link. Cancel and refresh the list to check identity details.',
          )}
        </p>
      )}
      <label>
        {t('分组', 'Group')}
        <input
          name="group"
          list="groups"
          defaultValue={item?.group}
          placeholder={t('未分组', 'Ungrouped')}
        />
      </label>
      <datalist id="groups">
        {groups.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
      <label htmlFor="tags">{t('标签', 'Tags')}</label>
      <div className="tag-input">
        <input
          name="tags"
          id="tags"
          placeholder={t('用逗号分隔多个标签', 'Separate tags with commas')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              addTags(e.currentTarget)
            }
          }}
        />
        <button
          type="button"
          className="icon"
          aria-label={t('添加标签', 'Add tags')}
          onClick={(e) =>
            addTags(e.currentTarget.form!.elements.namedItem('tags') as HTMLInputElement)
          }
        >
          <Plus size={16} />
        </button>
      </div>
      {tags.length > 0 && (
        <div className="chips">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="chip"
              aria-label={t('移除标签 ', 'Remove tag ') + tag}
              onClick={() => setTags(tags.filter((x) => x !== tag))}
            >
              {tag}
              <X size={13} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function IdentityFields({ item }: { item?: Identity }) {
  const { t } = useLocale()
  return (
    <>
      <label>
        {t('身份名称', 'Identity name')}
        <input
          name="name"
          defaultValue={item?.name}
          required
          placeholder={t('例如，运维账户', 'e.g. Operations')}
        />
      </label>
      <label>
        {t('SSH 用户名', 'SSH username')}
        <input
          name="username"
          defaultValue={item?.username}
          required
          placeholder="alice"
          autoCapitalize="none"
          spellCheck={false}
        />
      </label>
      <label>
        {t('认证方式', 'Authentication method')}
        <select name="kind" defaultValue={item?.kind ?? 'private_key'}>
          {(['private_key', 'password'] as const).map((kind) => (
            <option key={kind} value={kind}>
              {kindLabel(kind, t)}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        {t(
          '这里只保存身份名称、用户名与认证方式。请勿填写实际密码或私钥。',
          'Only the identity name, username, and method are saved. Do not enter a password or private key.',
        )}
      </p>
    </>
  )
}

export function Editor({ state, session, catalog, dismiss, saved, reload, signOut }: Props) {
  const { t } = useLocale()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // Device and identity pages can reflect different snapshots. Only a
  // deliberate change to the selector may clear the versioned device link.
  const [identityId, setIdentityId] = useState(
    state.action === 'save-device' ? (state.item?.identity_id ?? '') : '',
  )
  const [tags, setTags] = useState<string[]>(
    state.action === 'save-device' ? (state.item?.tags ?? []) : [],
  )
  const [invalid, setInvalid] = useState<string | null>(null)
  const blocked =
    state.action === 'delete' &&
    state.target.kind === 'identities' &&
    catalog.devices.some((d) => d.identity_id === state.target.item.id)
  const title =
    state.action === 'save-device'
      ? state.item
        ? t('编辑设备', 'Edit device')
        : t('添加设备', 'Add device')
      : state.action === 'save-identity'
        ? state.item
          ? t('编辑身份', 'Edit identity')
          : t('新建身份', 'New identity')
        : state.target.kind === 'devices'
          ? t('删除设备', 'Delete device')
          : t('删除身份', 'Delete identity')
  const conflict =
    error instanceof ApiProblem &&
    ['version_conflict', 'not_found', 'invalid_identity'].includes(error.code)
  // A create allocates a fresh ID on Server. Names may legitimately repeat,
  // so a later list read cannot prove which request created a matching item.
  const unconfirmed =
    state.action !== 'delete' && !state.item && error !== null && unconfirmedWrite(error)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (blocked || busy || conflict || unconfirmed) return
    const form = new FormData(e.currentTarget)
    const get = (field: string) => String(form.get(field) ?? '').trim()
    setError(null)
    setInvalid(null)
    setBusy(true)
    try {
      if (state.action === 'delete') {
        const selected = state.target
        if (selected.kind === 'devices') await devices.remove(session, selected.item)
        else await identities.remove(session, selected.item)
        saved(selected, true)
      } else if (state.action === 'save-device') {
        const data: NewDevice = {
          name: get('name'),
          host: get('host'),
          port: Number(get('port')),
          group: get('group'),
          tags: [...new Set([...tags, ...readTags(get('tags'))])],
          identity_id: identityId || null,
        }
        const problem = validate(data, t)
        if (problem) {
          setInvalid(problem)
          return
        }
        const item = await devices.save(session, data, state.item)
        saved({ kind: 'devices', item }, false)
      } else {
        // Read the exact DOM value. FormData replaces lone surrogates before
        // validation and the general text helper trims significant characters.
        const login = e.currentTarget.elements.namedItem('username')
        const data: NewIdentity = {
          name: get('name'),
          username: login instanceof HTMLInputElement ? login.value : '',
          kind: get('kind') === 'password' ? 'password' : 'private_key',
        }
        const problem = validate(data, t)
        if (problem) {
          setInvalid(problem)
          return
        }
        const item = await identities.save(session, data, state.item)
        saved({ kind: 'identities', item }, false)
      }
    } catch (e) {
      if (e instanceof ApiProblem && e.isExpired) signOut(true)
      else setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={title} dismiss={dismiss} locked={busy}>
      <form method="post" onSubmit={submit} autoComplete="off">
        <fieldset className="editor" disabled={busy || unconfirmed}>
          {state.action === 'save-device' ? (
            <DeviceFields
              item={state.item}
              catalog={catalog}
              identityId={identityId}
              setIdentityId={setIdentityId}
              tags={tags}
              setTags={setTags}
            />
          ) : state.action === 'save-identity' ? (
            <IdentityFields item={state.item} />
          ) : (
            <div className="confirm">
              <strong>{state.target.item.name}</strong>
              <p>
                {blocked
                  ? t(
                      '有设备正在使用此身份。请先移除关联，再删除身份。',
                      'Unlink this identity from its devices before deleting it.',
                    )
                  : state.target.kind === 'devices'
                    ? t(
                        '此操作会从账户中永久移除这条设备记录，不会改动远程主机。',
                        'This permanently removes the device record from your account. The remote host will be unchanged.',
                      )
                    : t(
                        '此操作会永久移除这条身份记录。',
                        'This permanently removes the identity from your account.',
                      )}
              </p>
            </div>
          )}
        </fieldset>
        {unconfirmed ? (
          <Problem>
            {t(
              '创建结果尚未确认。服务器可能已经保存了这条记录。请先刷新列表核对详情，避免重复创建。',
              'Creation is unconfirmed. The record may already be saved. Refresh the list and check its details before creating another.',
            )}
          </Problem>
        ) : error || invalid ? (
          <Problem>{invalid ?? describe(error, t)}</Problem>
        ) : null}
        <footer>
          <button className="secondary" type="button" disabled={busy} onClick={dismiss}>
            {t('取消', 'Cancel')}
          </button>
          {conflict || unconfirmed ? (
            <button type="button" className="primary" onClick={reload}>
              {unconfirmed
                ? t('刷新列表核对', 'Refresh and check list')
                : t('刷新列表', 'Refresh list')}
            </button>
          ) : (
            !blocked && (
              <button className={state.action === 'delete' ? 'danger' : 'primary'} disabled={busy}>
                {busy ? (
                  <Busy />
                ) : state.action === 'delete' ? (
                  <Trash2 size={16} />
                ) : (
                  <Check size={16} />
                )}
                {state.action === 'delete' ? t('确认删除', 'Delete') : t('保存', 'Save')}
              </button>
            )
          )}
        </footer>
      </form>
    </Dialog>
  )
}
