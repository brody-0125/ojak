package commerce.wms.infrastructure.repository

import tools.jackson.core.type.TypeReference
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskLine
import commerce.wms.domain.model.TaskStatus
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.infrastructure.jooq.tables.records.TaskRecord
import commerce.wms.infrastructure.jooq.tables.references.TASK
import java.time.Instant
import java.time.ZoneOffset
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class TaskStoreOutPortAdapter(private val db: DSLContext, private val json: JsonColumn) : TaskStorePort {
    override fun find(taskId: String): Task? = db.selectFrom(TASK).where(TASK.TASK_ID.eq(taskId)).fetchOne { it.toTask() }

    override fun lock(taskId: String): Task? =
        db.selectFrom(TASK).where(TASK.TASK_ID.eq(taskId)).forUpdate().fetchOne { it.toTask() }

    override fun findAssigned(worker: String, now: Instant): List<Task> =
        db.selectFrom(TASK)
            .where(
                TASK.STATUS.eq(TaskStatus.ASSIGNED.name),
                TASK.WORKER.eq(worker),
                TASK.LEASE_EXPIRES_AT.gt(now.atOffset(ZoneOffset.UTC)),
            )
            .orderBy(TASK.SEQ)
            .fetch { it.toTask() }

    override fun lockNextAvailable(types: Set<TaskType>, now: Instant): Task? {
        val expired = TASK.STATUS.eq(TaskStatus.ASSIGNED.name)
            .and(TASK.LEASE_EXPIRES_AT.le(now.atOffset(ZoneOffset.UTC)))
        return db.selectFrom(TASK)
            .where(TASK.TYPE.`in`(types.map { it.name }), TASK.STATUS.eq(TaskStatus.READY.name).or(expired))
            .orderBy(TASK.SEQ)
            .limit(1)
            .forUpdate()
            .skipLocked()
            .fetchOne { it.toTask() }
    }

    override fun lockByReference(referenceId: String, type: TaskType): Task? =
        db.selectFrom(TASK)
            .where(TASK.REFERENCE_ID.eq(referenceId), TASK.TYPE.eq(type.name))
            .forUpdate()
            .fetchOne { it.toTask() }

    override fun insert(task: Task) {
        db.insertInto(TASK)
            .set(TASK.TASK_ID, task.taskId)
            .set(TASK.TYPE, task.type.name)
            .set(TASK.STATUS, task.status.name)
            .set(TASK.REFERENCE_ID, task.referenceId)
            .set(TASK.WORKER, task.worker)
            .set(TASK.LEASE_EXPIRES_AT, task.leaseExpiresAt?.atOffset(ZoneOffset.UTC))
            .set(TASK.LINES, json.write(task.lines))
            .execute()
    }

    override fun update(task: Task) {
        db.update(TASK)
            .set(TASK.STATUS, task.status.name)
            .set(TASK.WORKER, task.worker)
            .set(TASK.LEASE_EXPIRES_AT, task.leaseExpiresAt?.atOffset(ZoneOffset.UTC))
            .set(TASK.LINES, json.write(task.lines))
            .where(TASK.TASK_ID.eq(task.taskId))
            .execute()
    }

    private fun TaskRecord.toTask() = Task(
        taskId!!,
        TaskType.valueOf(type!!),
        TaskStatus.valueOf(status!!),
        referenceId,
        worker,
        leaseExpiresAt?.toInstant(),
        json.read(lines!!, object : TypeReference<List<TaskLine>>() {}),
    )
}
