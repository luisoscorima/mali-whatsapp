import { useState } from 'react'

export function AdminUserAvatar({ email, picture }: { email: string; picture?: string | null }) {
  const [failedPicture, setFailedPicture] = useState<string>()
  const showPicture = picture && picture !== failedPicture

  return (
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-accent-soft text-sm font-semibold text-ink">
      {showPicture ? (
        <img
          src={picture}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedPicture(picture)}
        />
      ) : (
        email.charAt(0).toLocaleUpperCase()
      )}
    </span>
  )
}
