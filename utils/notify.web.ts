export function showToast(message: string) {
  if (typeof window !== 'undefined') {
    console.info('[SeekerLens]', message)
    const el = document.createElement('div')
    el.textContent = message
    Object.assign(el.style, {
      position: 'fixed',
      bottom: '76px',
      left: '50%',
      transform: 'translateX(-50%)',
      background: '#14F195',
      color: '#04110B',
      fontWeight: '700',
      fontSize: '13px',
      padding: '10px 18px',
      borderRadius: '999px',
      zIndex: '99999',
      boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    })
    document.body.appendChild(el)
    setTimeout(() => el.remove(), 2800)
  }
}
