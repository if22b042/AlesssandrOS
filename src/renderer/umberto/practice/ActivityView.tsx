import { Button } from '../../ui'
import { CardsReview } from './CardsReview'
import { MockRun } from './MockRun'
import type { Activity } from './practiceModel'
import { QuizRun } from './QuizRun'
import { TeachRun } from './TeachRun'

export function ActivityView({ course, activity, onOpen, onExit }: { course: string; activity: Activity; onOpen: (path: string, page?: number) => void; onExit: () => void }) {
  return (
    <>
      <p>
        <Button variant="quiet" onClick={onExit}>
          Back to the subject
        </Button>
      </p>
      {activity.kind === 'cards' ? (
        <CardsReview course={course} {...(activity.topic !== undefined ? { topic: activity.topic } : {})} onExit={onExit} />
      ) : activity.kind === 'quiz' ? (
        <QuizRun course={course} id={activity.id} onOpen={onOpen} onExit={onExit} />
      ) : activity.kind === 'mock' ? (
        <MockRun course={course} id={activity.id} onOpen={onOpen} />
      ) : (
        <TeachRun course={course} topic={activity.topic} onOpen={onOpen} />
      )}
    </>
  )
}
