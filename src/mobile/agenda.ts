import {createHash} from 'node:crypto'
import type {AppDatabase} from '../main/database'
import {calendarReminderSchedule} from '../shared/calendar-reminders'
import {todoReminderSchedule} from '../shared/todos'
import {send} from './bridge'

export function reminderId(username: string, key: string, time: number, title: string, body: string) {
    return 'agenda-' + createHash('sha256').update(JSON.stringify([username, key, time, title, body])).digest('hex')
}

export function scheduleAgenda(db: AppDatabase) {
    const username = db.getAccount()?.username
    const alerts: { id: string, title: string, body: string, time: number }[] = []
    const add = (key: string, title: string, body: string, time?: number) => {
        if (!username || !time || time <= Date.now()) return
        const id = reminderId(username, key, time, title, body)
        alerts.push({id, title, body, time})
    }
    if (username) {
        for (const event of db.getCalendarEvents(username)) {
            add('calendar:' + event.id, event.title, event.startDate + ' ' + (event.allDay ? '全天' : event.startTime) +
                (event.location ? ' · ' + event.location : ''), calendarReminderSchedule(event)?.remindAt)
        }
        for (const todo of db.getTodos(username)) {
            add('todo:' + todo.id, todo.title, '截止时间：' + todo.dueDate + ' ' + todo.dueTime, todoReminderSchedule(todo)?.remindAt)
        }
    }
    send('agenda', alerts.sort((a, b) => a.time - b.time))
}
