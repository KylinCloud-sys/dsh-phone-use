// 输入框右下方的「手机权限」三档开关：读取/写入宿主里的 phone_wake 权限。
// 纯 React.createElement：不依赖 Harness 的 client 私有包。
window.__ModuleLoader__.load({
  id: 'dsh-phone-use',
  factory: (require) => {
    const React = require('react')
    const ReactDOM = require('react-dom')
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

    function Chevron({ open }) {
      return h(
        'svg',
        {
          width: 12,
          height: 12,
          viewBox: '0 0 12 12',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block', flex: 'none', opacity: open ? 1 : 0.8 },
        },
        h('path', {
          d: open ? 'M3 7.5L6 4.5L9 7.5' : 'M3 4.5L6 7.5L9 4.5',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function CheckMark() {
      return h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': true,
          style: { display: 'block', flex: 'none' },
        },
        h('path', {
          d: 'M20 6L9 17l-5-5',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function WakePermission(props) {
      const sessionId = (props && props.sessionId) || ''
      const [policy, setPolicy] = React.useState('block')
      const [open, setOpen] = React.useState(false)
      const [activeIndex, setActiveIndex] = React.useState(0)
      const [menuPosition, setMenuPosition] = React.useState(null)
      const rootRef = React.useRef(null)
      const buttonRef = React.useRef(null)
      const menuRef = React.useRef(null)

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

      React.useEffect(() => {
        if (!open) return undefined

        function onPointerDown(event) {
          const inTrigger = rootRef.current && rootRef.current.contains(event.target)
          const inMenu = menuRef.current && menuRef.current.contains(event.target)
          if (!inTrigger && !inMenu) setOpen(false)
        }
        function onKeyDown(event) {
          if (event.key === 'Escape') {
            event.preventDefault()
            setOpen(false)
            if (buttonRef.current) buttonRef.current.focus()
          } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            setActiveIndex((index) => (index + 1) % LEVELS.length)
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActiveIndex((index) => (index + LEVELS.length - 1) % LEVELS.length)
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            commit(LEVELS[activeIndex].value)
          } else if (event.key === 'Tab') {
            setOpen(false)
          }
        }

        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        if (menuRef.current) menuRef.current.focus({ preventScroll: true })
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open, activeIndex])

      function openMenu() {
        const button = buttonRef.current
        if (!button) return
        const rect = button.getBoundingClientRect()
        const width = 176
        setMenuPosition({
          left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
          bottom: Math.max(8, window.innerHeight - rect.top + 6),
        })
        const index = LEVELS.findIndex((level) => level.value === policy)
        setActiveIndex(index < 0 ? 0 : index)
        setOpen(true)
      }

      function commit(value) {
        setOpen(false)
        setPolicy(value)
        writePolicy(sessionId, value).then((saved) => {
          if (saved) setPolicy(saved)
        })
        if (buttonRef.current) buttonRef.current.focus()
      }

      const current = LEVELS.find((level) => level.value === policy) || LEVELS[0]

      const trigger = h(
        'button',
        {
          ref: buttonRef,
          type: 'button',
          'aria-label': '手机权限：' + current.label,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          title: '手机权限（仅本会话）：' + current.hint,
          onClick: () => {
            if (open) setOpen(false)
            else openMenu()
          },
          onKeyDown: (event) => {
            if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault()
              openMenu()
            }
          },
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            height: '28px',
            padding: '0 6px',
            border: 'none',
            borderRadius: 'var(--dsw-radius-sm)',
            background: open ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            fontFamily: 'inherit',
            fontSize: '13px',
            lineHeight: '20px',
            fontWeight: 500,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            outline: 'none',
          },
          onMouseEnter: (event) => {
            if (!open) event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover)'
          },
          onMouseLeave: (event) => {
            if (!open) event.currentTarget.style.background = 'transparent'
          },
        },
        h('span', null, '手机权限'),
        h(
          'span',
          {
            style: {
              display: 'inline-block',
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background:
                policy === 'always'
                  ? 'var(--dsw-alias-state-success-primary)'
                  : policy === 'once'
                    ? 'var(--dsw-alias-state-warn-primary)'
                    : 'var(--dsw-alias-label-caption)',
            },
          },
        ),
        h('span', { style: { color: 'var(--dsw-alias-label-primary)' } }, current.label),
        h(Chevron, { open }),
      )

      const menu = open
        ? ReactDOM.createPortal(
            h(
              'div',
              {
                ref: menuRef,
                role: 'menu',
                'aria-label': '手机权限',
                tabIndex: -1,
                style: {
                  position: 'fixed',
                  left: menuPosition ? menuPosition.left : 8,
                  bottom: menuPosition ? menuPosition.bottom : 8,
                  zIndex: 1100,
                  boxSizing: 'border-box',
                  width: '176px',
                  padding: '4px',
                  display: 'flex',
                  flexDirection: 'column',
                  borderRadius: 'var(--dsw-radius-md)',
                  background: 'var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay))',
                  backdropFilter: 'var(--dsw-menu-backdrop-filter, none)',
                  boxShadow: 'var(--dsw-elevation-prominent)',
                  fontFamily: 'var(--dsw-font-family)',
                  outline: 'none',
                },
              },
              h(
                'div',
                {
                  role: 'presentation',
                  style: {
                    padding: '4px 8px 3px',
                    fontSize: '11px',
                    lineHeight: '15px',
                    color: 'var(--dsw-alias-label-tertiary)',
                  },
                },
                '手机权限',
              ),
              LEVELS.map((level, index) =>
                h(
                  'button',
                  {
                    key: level.value,
                    type: 'button',
                    role: 'menuitemradio',
                    'aria-checked': policy === level.value,
                    title: level.hint,
                    onClick: () => commit(level.value),
                    onMouseEnter: () => setActiveIndex(index),
                    onFocus: () => setActiveIndex(index),
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      width: '100%',
                      minHeight: '34px',
                      padding: '6px 8px',
                      border: 'none',
                      borderRadius: 'var(--dsw-radius-md)',
                      background:
                        activeIndex === index ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
                      color: 'var(--dsw-alias-label-primary)',
                      fontFamily: 'inherit',
                      fontSize: '13px',
                      lineHeight: '20px',
                      textAlign: 'left',
                      cursor: 'pointer',
                      outline: 'none',
                    },
                  },
                  h('span', { style: { flex: 1 } }, level.label),
                  policy === level.value ? h(CheckMark) : null,
                ),
              ),
            ),
            document.body,
          )
        : null

      return h(React.Fragment, null, h('span', { ref: rootRef }, trigger), menu)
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
