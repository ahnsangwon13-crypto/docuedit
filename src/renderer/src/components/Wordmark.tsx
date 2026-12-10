interface WordmarkProps {
  className?: string
}

export function Wordmark({ className }: WordmarkProps) {
  return (
    <span className={className ? `wordmark ${className}` : 'wordmark'}>
      Docu<span className="wordmark-accent">Edit</span>
    </span>
  )
}
