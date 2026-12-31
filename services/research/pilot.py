"""Isolated read-only B-team pilot. Inputs are enumerations, never data or keys."""

from packages.contracts.pilot_research import CloudProvider, CloudScenario
from services.quant.pilot_holdout import historical_study
from services.research.pilot_cloud import replay_cloud, validate_route
from services.research.pilot_teams import team_archive


def run_pilot(provider: CloudProvider = "openai", scenario: CloudScenario = "normal") -> dict:
    """Replay cloud protocol and read independent history. Neither authorizes the other."""
    validate_route(provider, scenario)
    # Finish the historical holdout transaction before any tool may reproduce it.
    study, reads, blocked = historical_study()
    teams, isolation = team_archive(study, reads, blocked)
    cloud = replay_cloud(provider, scenario)
    return dict(cloud=cloud, study=study, teams=teams, isolation=isolation)
