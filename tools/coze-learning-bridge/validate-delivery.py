"""Validate actual OpenAPI 3.0 contracts and write equivalent YAML. No network/API calls."""
from pathlib import Path
import json, sys, hashlib
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tmp/openapi-validation'))
import yaml
from openapi_spec_validator import validate_spec
from openapi_schema_validator import OAS30Validator
out=ROOT/'比赛资料/智能体大赛/交付/历史版本/旧扣子导出'
results=[]
for p in sorted((out/'插件').rglob('*_OpenAPI.json')):
    doc=json.loads(p.read_text(encoding='utf-8'))
    validate_spec(doc)
    target=p.with_suffix('.yaml')
    target.write_text(yaml.safe_dump(doc,allow_unicode=True,sort_keys=False),encoding='utf-8')
    assert yaml.safe_load(target.read_text(encoding='utf-8'))==doc
    # Test translated conditional constraints, not only document syntax.
    if '飞行原理计算_HTTP替代' in p.name:
        schema=doc['paths']['/calculate_lift']['post']['requestBody']['content']['application/json']['schema']
        validator=OAS30Validator(schema)
        valid={'solve_for':'lift_n','density_kg_m3':1.2,'true_airspeed':50,'airspeed_unit':'m/s','wing_area_m2':20,'lift_coefficient':.8}
        validator.validate(valid)
        assert list(validator.iter_errors({**valid,'density_kg_m3':0}))
        assert list(validator.iter_errors({**valid,'lift_n':24000}))
        stall=doc['paths']['/calculate_stall_speed_ratio']['post']['requestBody']['content']['application/json']['schema']
        validator=OAS30Validator(stall)
        validator.validate({'load_factor':4})
        assert list(validator.iter_errors({'load_factor':4,'baseline_stall_speed':100}))
        validator.validate({'load_factor':4,'baseline_stall_speed':100,'speed_unit':'kt'})
    results.append({'json':str(p.relative_to(out)),'yaml':str(target.relative_to(out)),'valid_openapi_3_0':True,'yaml_equivalent':True,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
report={'scope':'offline structural validation, not Coze platform acceptance','passed':True,'documents':results}
(out/'管理/格式校验结果.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'validated_openapi':len(results),'matching_yaml':len(results),'conditional_constraints_preserved':True}))
