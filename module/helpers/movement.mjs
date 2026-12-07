/** AP a normal sprint costs (50 ft in a line). */
export const SPRINT_AP_COST = 5
/** AP a sprint costs with the Savage Sprint perk. */
export const SAVAGE_SPRINT_AP_COST = 3

/**
 * AP cost of one sprint for this actor: 3 with the Savage Sprint perk ("You can spend 3 action
 * points on your turn to sprint instead of 5"), otherwise 5.
 */
export function getSprintApCost(actor) {
    const savageSprint = actor?.items?.some?.((i) => i.type === 'perk' && i.name === 'Savage Sprint')
    return savageSprint ? SAVAGE_SPRINT_AP_COST : SPRINT_AP_COST
}

export function getLastWaypointGroup(waypoints) {
    const waypointGroup = []
    const waypointsCount = waypoints.length - 1
    for (let i = waypointsCount; i >= 0; i--) {
        // if is first waypoint, or was intermediate step
        if (i === waypointsCount || waypoints[i].intermediate) {
            waypointGroup.push(waypoints[i])
        } else { // else break
            break;
        };
    }

    return waypointGroup
}

export function sumWaypoints(waypoints, actor) {
    const groupDistance = waypoints.reduce((acc, w) => {
        acc += w.cost
        return acc
    }, 0)
    return getApCost(groupDistance, actor)
}

export function getApCost(distance, actor) {
    const gridDistance = game.scenes.active.grid.distance
    const normalApCost = distance / gridDistance
    const sprintApCost = getSprintApCost(actor)

    // Walk square by square while that's no more expensive than a sprint
    if (normalApCost < sprintApCost + 1) return normalApCost

    const sprintSpeed = gridDistance * 10

    const sprintsCount = Math.max(Math.round(distance / sprintSpeed), 1)
    const remainingDistance = Math.max(distance - (sprintSpeed * sprintsCount), 0)

    const cost = (sprintsCount * sprintApCost) + (remainingDistance / gridDistance)

    return cost
}
