// 输入框右下方的「手机权限」三档开关：读取/写入宿主里的 phone_wake 权限。
// 纯 React.createElement：不依赖 Harness 的 client 私有包。
window.__ModuleLoader__.load({
  id: 'dsh-phone-use',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const API = '/phone-use/wake-policy'
    const LEVELS = [
      { value: 'block', label: '禁止', hint: 'phone_wake 会被宿主直接拒绝，手机不会醒来。' },
      { value: 'once', label: '允许一次', hint: '只放行下一次 phone_wake，用后自动回到禁止。' },
      { value: 'always', label: '永久允许', hint: '本会话内 phone_wake 一直放行，直到改回禁止。' },
    ]

    function readPolicy(sessionId) {
      return fetch(API + '?sessionId=' + encodeURIComponent(sessionId || ''), { cache: 'no-store' })
        .then((response) => response.json())
        .then((result) => (result && result.ok ? result.policy : null))
        .catch(() => null)
    }

    function writePolicy(sessionId, policy) {
      return fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, policy }),
      })
        .then((response) => response.json())
        .then((result) => (result && result.ok ? result.policy : null))
        .catch(() => null)
    }

    function WakePermission(props) {
      const sessionId = (props && props.sessionId) || ''
      const [policy, setPolicy] = React.useState('block')

      React.useEffect(() => {
        let live = true
        readPolicy(sessionId).then((value) => {
          if (live && value) setPolicy(value)
        })
        const timer = setInterval(() => {
          readPolicy(sessionId).then((value) => {
            if (live && value) setPolicy(value)
          })
        }, 1500)
        return () => {
          live = false
          clearInterval(timer)
        }
      }, [sessionId])

      function change(event) {
        const value = event.target.value
        setPolicy(value)
        writePolicy(sessionId, value).then((saved) => {
          if (saved) setPolicy(saved)
        })
      }

      const current = LEVELS.find((level) => level.value === policy) || LEVELS[0]
      return h(
        'label',
        {
          title: '手机权限（仅本会话）：' + current.hint,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            color: 'var(--dsw-alias-label-secondary)',
            fontSize: '12px',
            whiteSpace: 'nowrap',
          },
        },
        h('span', null, '手机权限'),
        h(
          'select',
          {
            'aria-label': '手机权限',
            value: policy,
            onChange: change,
            style: {
              background: 'var(--dsw-alias-bg-layer-2)',
              color: 'var(--dsw-alias-label-primary)',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: '6px',
              fontSize: '12px',
              padding: '2px 4px',
              cursor: 'pointer',
            },
          },
          LEVELS.map((level) => h('option', { key: level.value, value: level.value }, level.label)),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.right', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.right',
              id: 'dsh-phone-use-wake-policy',
              order: 30,
              inject: (sessionId) => ({ sessionId }),
            },
            WakePermission,
          ),
        )
      },
    }
  },
})
