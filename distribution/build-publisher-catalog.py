"""Expose curated publisher families through the owned managed-inference bridge."""
import copy
import argparse
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
EXTENSION = HERE.parent / 'src-tauri/resources/runtime-setup/hf-extension'
sys.path.insert(0, str(EXTENSION))
from hf_catalog import build_plan, stable_id
from hf_download import validate_entry
from model_modes import apply_operating_modes, snapshot_metadata, native_model_bindings


def build():
    catalog = json.loads((HERE / 'hf-research/expanded-catalog.json').read_text(encoding='utf-8'))
    artifacts = {a['id']: a for a in catalog['artifacts']}
    entries, seen = [], set()
    for family, label, model_type in [('flint', 'Flint 40B A2.5B', 'flint'), ('raon-1-mini', 'Raon 1 mini', 'raon1_mini')]:
        models = [m for m in catalog['models'] if m['id'] == family or m.get('variantOf') == family]
        native_ids = [m['id'] for m in models]
        for model in models:
            weights = model.get('weightArtifacts', model['artifacts'])
            pins = [artifacts[a] for a in model['artifacts']]
            primary = artifacts[weights[0]]
            repository, revision = primary['repo'], primary['revision']
            if any(p['repo'] != repository or p['revision'] != revision for p in pins):
                raise ValueError('Publisher family has mixed repository pins')
            fmt = 'gguf' if primary['filename'].endswith('.gguf') else 'safetensors'
            key = 'gguf:' + primary['filename'] if fmt == 'gguf' else 'safetensors:.'
            identifier = stable_id(repository, key)
            if identifier in seen:
                continue
            seen.add(identifier)
            entry = {
                'id': identifier, 'repository': repository, 'revision': revision, 'variantKey': key,
                'name': label + ' · ' + model['precision'], 'quantization': model['precision'],
                'format': fmt, 'subdirectory': '', 'modelType': model_type, 'architectures': [],
                'contextTokens': 8192, 'familyId': 'publisher-' + family, 'familyLabel': label,
                'nativeModelIds': native_ids, 'license': model['license'], 'sourceUrl': 'https://huggingface.co/' + repository,
                'files': [{'repository': p['repo'], 'revision': p['revision'], 'filename': p['filename'],
                           'bytes': p['bytes'], 'sha256': p['sha256'], 'role': 'model' if p['id'] in weights else 'support',
                           'pinned': True} for p in pins],
                'installable': model.get('installable') is not False, 'status': 'not-installed',
                'runtime': {'adapter': 'gguf' if fmt == 'gguf' else None, 'available': False, 'inferenceVerified': False,
                            'reason': 'Managed Windows CPU runtime; generation is checked after installation' if fmt == 'gguf' else
                                      'Choose a GGUF variant for the managed Windows runtime. This publisher format needs a different runtime.'},
            }
            entry['bytes'] = sum(p['bytes'] for p in entry['files'])
            if entry['installable']:
                validate_entry(entry)
            entries.append(entry)
    extra = HERE / 'hf-research/bartowski--RecursiveSI_flint-GGUF.api.json'
    if extra.is_file():
        for value in build_plan(json.loads(extra.read_text()))['variants']:
            if value['id'] in seen:
                continue
            entry = copy.deepcopy(value)
            entry.update(familyId='publisher-flint', familyLabel='Flint 40B A2.5B', modelType='flint',
                         contextTokens=8192, nativeModelIds=[m['id'] for m in catalog['models']
                            if m['id'] == 'flint' or m.get('variantOf') == 'flint'])
            entries.append(entry)
            seen.add(entry['id'])
    spark_communities = {
        'spark-x26-4b': 'bartowski/Spark-X2.6-4B-GGUF',
        'spark-x25-4b': 'mradermacher/Spark-X2.5-4B-GGUF',
        'spark-x25-1-7b': 'ngquocvinh/Spark-X2.5-1.7B-GGUF',
    }
    for repository, family, label in [
            ('hkust-aaron/EdgeRock-4B-GGUF', 'edgerock-4b', 'EdgeRock-4B'),
            ('bartowski/migtissera_Tess-4.5-27B-GGUF', 'tess-45-27b', 'Tess 4.5 27B'),
            ('XHToken/Spark-X2.6-4B-GGUF', 'spark-x26-4b', 'Spark X2.6 4B'),
            ('XHToken/Spark-X2.5-4B-GGUF', 'spark-x25-4b', 'Spark-X2.5-4B'),
            ('XHToken/Spark-X2.5-1.7B-GGUF', 'spark-x25-1-7b', 'Spark-X2.5-1.7B')]:
        native_root = 'hf-xhtoken-spark-x2-5-4b' if family == 'spark-x25-4b' else family
        native_ids = [model['id'] for model in catalog['models'] if model['id'] == native_root or model.get('variantOf') == native_root]
        original = {'edgerock-4b': 'rockmatrix-ai/EdgeRock', 'tess-45-27b': 'migtissera/Tess-4.5-27B'}.get(family, repository.removesuffix('-GGUF'))
        quantizations = set()
        for source_repository in [repository] + ([spark_communities[family]] if family in spark_communities else []):
            metadata = json.loads((HERE / 'hf-research' / (source_repository.replace('/', '--') + '.api.json')).read_text(encoding='utf-8'))
            if source_repository != repository:
                from hf_discovery import same_checkpoint
                if not same_checkpoint(metadata, {original.lower()}):
                    raise ValueError('Community checkpoint lineage differs: ' + source_repository)
            for value in build_plan(metadata)['variants']:
                if value['format'] != 'gguf' or value['id'] in seen or value['quantization'] in quantizations:
                    continue
                entry = copy.deepcopy(value)
                entry.update(familyId='publisher-' + family, familyLabel=label, contextTokens=8192,
                             nativeModelIds=native_ids, originalRepository=original)
                if family in spark_communities:
                    entry['modelType'] = 'spark2_5'
                entries.append(entry)
                seen.add(entry['id'])
                quantizations.add(entry['quantization'])
    # Dory's architecture needs the publisher's llama.cpp fork. Use the
    # existing native checkpoint paths and install receipts for every quant.
    for model in catalog['models']:
        if model.get('modeAliasOf') or model.get('installation', {}).get('adapterId') != 'dory-native-text-v1':
            continue
        artifact_id, = model['artifacts']
        artifact = artifacts[artifact_id]
        repository, revision = artifact['repo'], artifact['revision']
        key = 'gguf:' + artifact['filename']
        pin = {key: artifact[key] for key in ('filename', 'bytes', 'sha256')}
        pin.update(repository=repository, revision=revision, role='model', pinned=True)
        entry = {
            'id': stable_id(repository, key), 'variantKey': key, 'format': 'gguf', 'subdirectory': '',
            'repository': repository, 'revision': revision, 'sourceUrl': model['sourceUrl'],
            'originalRepository': 'nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16',
            'name': model['label'] + ' · ' + model['precision'], 'quantization': model['precision'],
            'familyId': 'publisher-dory-4b', 'familyLabel': model['label'], 'license': model['license'],
            'category': 'text', 'inputModalities': ['text'], 'outputModalities': ['text'],
            'nativeModelIds': list(model['modeProfiles'].values()), 'nativeWeightProfile': model['id'],
            'modelType': 'dory', 'managedEngine': 'dory-cuda13-v1', 'contextTokens': 32768,
            'supportedContextTokens': 262144, 'files': [pin], 'bytes': pin['bytes'], 'installable': True,
            'status': 'not-installed', 'runtime': {'adapter': 'gguf', 'available': False, 'inferenceVerified': False,
                'reason': 'Dory prepares its CUDA runtime on supported NVIDIA GPUs and reuses verified installed weights.'},
        }
        validate_entry(entry)
        entries.append(entry)
    from bundled_catalog import append_presets
    entries = append_presets(catalog, entries, HERE / 'hf-research/bundled-quantizations.json', HERE / 'hf-research/bundled-quants')
    from requested_catalog import append_requested
    entries = append_requested(entries, HERE / 'hf-research/requested-models.json', HERE / 'hf-research/requested-models')
    from tts_catalog import append_tts
    entries = append_tts(entries, HERE / 'hf-research/requested-models')
    from hf_generation import supports as supports_generation
    from hf_edge0 import supports as supports_edge0
    components=json.loads((EXTENSION/'budget3d-runtime/components.json').read_text(encoding='utf-8'))['components']
    for entry in entries:
        if supports_edge0(entry):
            entry.update(managedEngine='edge0-cuda13-v1',modelType='edge0_latent_moe')
            entry['runtime'].update(adapter='edge0',available=False,inferenceVerified=False,
                reason='The pinned Edge0 CLI/Strata runtime prepares automatically and connects to Native or ECHO. Requires CUDA 13, at least 16 GiB VRAM and 20 GiB available system RAM. Real generation is required before Ready.')
        if supports_generation(entry):
            entry['generationRuntime']='budget3d-idol-v1'
            entry['componentBytes']=sum(item['bytes'] for item in components)
            entry['runtime'].update(adapter='budget3d-idol',available=False,inferenceVerified=False,
                reason='The pinned Budget3D/IDOL engine, Gaussian decoders, DINOv3 and FLUX.2 VAE prepare in an isolated runtime. DINOv3 requires publisher access. Native generation and ECHO tools use the same image-to-3D pipeline; actual generation must pass before Ready.')
    for entry in entries:
        entry['builtIn'] = True
    from echo_catalog import publisher_echo_policy
    from hf_catalog import echo_context_tokens
    publisher_echo_policy(entries,HERE/'hf-research',echo_context_tokens)
    apply_operating_modes(entries,snapshot_metadata(HERE/'hf-research'))
    from hf_nanbeige_extreme import catalog_entry as extreme_catalog_entry, original_catalog_entry
    entries.extend((validate_entry(extreme_catalog_entry()), validate_entry(original_catalog_entry())))
    entries.sort(key=lambda e: (e['familyId'], e.get('catalogOrder', 0), e['format'] != 'gguf', e['bytes'], e['id']))
    # Keep the existing publisher-patched Loyal edition in reproducible builds.
    entries.append(validate_entry(json.loads((HERE / 'hf-research/loyal-reviewed-entry.json').read_text(encoding='utf-8'))))
    from speech_support import speech_support
    return {'schema': 1, 'entries': entries, 'speechSupport': speech_support(catalog, entries)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    result = build()
    from bundled_catalog import coverage
    catalog = json.loads((HERE / 'hf-research/expanded-catalog.json').read_text(encoding='utf-8'))
    from computer_catalog import build_computer_catalog
    computer_catalog = build_computer_catalog(HERE/'hf-research/requested-models', result['entries'])
    for entry in result['entries']:
        if entry.get('computerRuntime'):
            entry['computerBaseBytes'] = computer_catalog['profiles'][entry['computerRuntime']]['baseBytes']
    outputs = {EXTENSION / 'publisher-models.json': json.dumps(result, ensure_ascii=False, indent=2) + '\n',
               HERE / 'builtin-quant-coverage.json': json.dumps(coverage(catalog, result['entries']), indent=2) + '\n'}
    outputs[EXTENSION/'computer-models.json'] = json.dumps(computer_catalog, indent=2)+'\n'
    outputs[EXTENSION/'native-model-bindings.json'] = json.dumps(native_model_bindings(catalog),ensure_ascii=False,separators=(',',':'))+'\n'
    for target, source in outputs.items():
        if args.check:
            if not target.is_file() or target.read_text(encoding='utf-8') != source:
                raise ValueError('Regenerate the bundled quant catalog: ' + str(target))
        else:
            target.write_text(source, encoding='utf-8')
    print(json.dumps({'families': len({e['familyId'] for e in result['entries']}), 'variants': len(result['entries']),
                      'ggufVariants': sum(e['format'] == 'gguf' for e in result['entries']),
                      'windowsGgufVariants': sum(e['format'] == 'gguf' and e['runtime'].get('adapter') == 'gguf' for e in result['entries'])}))
