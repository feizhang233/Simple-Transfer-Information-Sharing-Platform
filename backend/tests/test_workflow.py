from app.workflow import next_status, previous_status


def test_forward_workflow_is_fixed():
    assert next_status("WAITING_TRANSFER") == "WAITING_AUTHORIZATION"
    assert next_status("WAITING_AUTHORIZATION") == "WAITING_PDF"
    assert next_status("WAITING_PDF") == "COMPLETED"


def test_return_workflow_moves_one_stage_back():
    assert previous_status("WAITING_TRANSFER") == "DRAFT"
    assert previous_status("WAITING_AUTHORIZATION") == "WAITING_TRANSFER"
    assert previous_status("WAITING_PDF") == "WAITING_AUTHORIZATION"
    assert previous_status("COMPLETED") == "WAITING_PDF"
